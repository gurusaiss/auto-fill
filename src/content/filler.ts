import type { FieldMapping } from "../shared/types";

export interface FillResult {
  filled: number;
  skipped: number;
  details: { fieldId: string; status: "filled" | "skipped"; reason?: string }[];
}

// ── Radio group fill ──────────────────────────────────────────────────────────

export function fillRadioGroup(groupName: string, value: string): boolean {
  const radios = Array.from(
    document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${groupName}"]`)
  );
  if (!radios.length) return false;
  const lower = value.toLowerCase().trim();

  const target = radios.find(r => {
    try {
      const lbl = (
        (r.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(r.id)}"]`)?.innerText : null) ||
        r.labels?.[0]?.innerText ||
        r.value
      )?.trim().toLowerCase() ?? "";
      return lbl === lower || lbl.includes(lower) || lower.includes(lbl);
    } catch { return false; }
  });

  if (!target) return false;
  target.click();
  target.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// ── Synchronous fill (inputs, native selects, contenteditable) ────────────────

export function fillFields(mappings: FieldMapping[]): FillResult {
  let filled = 0;
  let skipped = 0;
  const details: FillResult["details"] = [];

  for (const mapping of mappings) {
    if (mapping.skipped || !mapping.value) {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: mapping.skipReason });
      continue;
    }

    if (mapping.fieldId.startsWith("galaxy-radio-")) {
      const groupName = mapping.fieldId.slice("galaxy-radio-".length);
      const ok = fillRadioGroup(groupName, mapping.value);
      if (ok) { filled++; details.push({ fieldId: mapping.fieldId, status: "filled" }); }
      else     { skipped++; details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "Radio option not found" }); }
      continue;
    }

    const el = document.getElementById(mapping.fieldId) as HTMLElement | null;
    if (!el) {
      // Common on multi-step wizards (Workday) where dynamic-section IDs
      // become stale after navigation — silently skip, not a real error.
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "Element not found" });
      continue;
    }

    if (isCustomDropdown(el)) {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "Custom dropdown — async fill pending" });
      continue;
    }

    if (el.tagName === "INPUT" && isReactSelectSearchInput(el as HTMLInputElement)) {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "React-Select combobox — async fill pending" });
      continue;
    }

    // MM/YYYY format-mask / picker inputs need a multi-strategy async approach
    // (type-by-digit, then paste, then click picker). Skip here and handle below.
    if (el.tagName === "INPUT" && isMonthYearPickerInput(el as HTMLInputElement)) {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "MM/YYYY input — async fill pending" });
      continue;
    }

    // Autocomplete / typeahead inputs (Greenhouse city picker, Lever location, etc.)
    // need to type → wait for suggestions → click. If we plain-fill them here,
    // the blur event closes the suggestion dropdown without selecting.
    if (el.tagName === "INPUT" && isAutocompleteInput(el as HTMLInputElement)) {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "Autocomplete input — async fill pending" });
      continue;
    }

    const success = fillElement(el, mapping.value);
    if (success) {
      filled++;
      details.push({ fieldId: mapping.fieldId, status: "filled" });
    } else {
      skipped++;
      details.push({ fieldId: mapping.fieldId, status: "skipped", reason: "Fill failed" });
    }
  }

  return { filled, skipped, details };
}

// ── Async fill for custom dropdowns (click-to-open) ───────────────────────────

export async function fillCustomDropdowns(
  mappings: FieldMapping[],
  abortSignal?: { aborted: boolean }
): Promise<number> {
  let filled = 0;
  const toFill = mappings.filter((m) => !m.skipped && m.value);

  // Diagnostic — surfaces WHY a dropdown wasn't filled. Visible in the
  // content-script console (DevTools on the job-application tab). Includes
  // a peek at the element's nearby text so we can see whether the label is
  // there in the DOM but the resolver isn't finding it.
  try {
    console.groupCollapsed(`[FillR] fillCustomDropdowns — ${mappings.length} mapping(s) in, ${toFill.length} with values`);
    for (const m of mappings) {
      const el = document.getElementById(m.fieldId) as HTMLElement | null;
      const tag = el ? `<${el.tagName.toLowerCase()}>` : "(null)";
      const cd = el ? isCustomDropdown(el) : false;
      const willFill = !m.skipped && !!m.value && !!el && (cd || el.tagName === "SELECT" || el.tagName === "INPUT");
      const status = willFill ? "→ FILL" : (m.value ? "skip" : "no value");
      // Peek at ancestor structure — same logic the resolver uses. Helps
      // diagnose label-extraction failures without leaving the tab.
      let nearby = "";
      if (el) {
        let n: HTMLElement | null = el.parentElement;
        for (let d = 0; d < 8 && n && !nearby; d++) {
          const auto = n.getAttribute("data-automation-id") ?? "";
          const cls  = typeof n.className === "string" ? n.className.slice(0, 60) : "";
          const lblCount = n.querySelectorAll("label").length;
          if (auto || /formField|form-field|formItem|question/i.test(cls) || lblCount > 0) {
            const lbl = n.querySelector("label,[class*='label'],h1,h2,h3,h4,legend");
            const text = (lbl as HTMLElement | null)?.innerText?.trim().slice(0, 80) ?? "";
            nearby = `  ancestorDepth=${d} auto="${auto}" cls="${cls}" labels=${lblCount} labelText="${text}"`;
            break;
          }
          n = n.parentElement;
        }
      }
      console.log(`  ${status}  id=${m.fieldId}  key=${m.profileKey ?? "(none)"}  value=${JSON.stringify(m.value)}  el=${tag}  isCustomDropdown=${cd}${nearby}`);
    }
    console.groupEnd();
  } catch { /* console grouping is non-essential */ }

  for (const mapping of toFill) {
    if (abortSignal?.aborted) break;

    if (mapping.fieldId.startsWith("galaxy-radio-")) continue;
    const el = document.getElementById(mapping.fieldId) as HTMLElement | null;
    if (!el) continue; // stale ID from a re-rendered form — silent skip

    if (el.tagName === "SELECT") {
      tryUpdateCustomSelectUI(el as HTMLSelectElement, mapping.value);
      filled++;
      continue;
    }

    // ── MM/YYYY click-picker (calendar overlay with month grid + year nav) ──
    // Some forms render dates as a single MM/YYYY input that opens a custom
    // popup picker. Direct text input doesn't stick; we need to click + navigate.
    if (el.tagName === "INPUT" && isMonthYearPickerInput(el as HTMLInputElement)) {
      const inp = el as HTMLInputElement;
      const ok = await fillMonthYearPicker(inp, mapping.value);
      if (ok) filled++;
      continue;
    }

    if (el.tagName === "INPUT" && isAutocompleteInput(el as HTMLInputElement)) {
      const inp = el as HTMLInputElement;

      // React-Select FIRST: setting inp.value via native setter doesn't update
      // React-Select's internal state. Click the parent trigger and select.
      if (isReactSelectSearchInput(inp)) {
        const trigger = (inp.closest('[class*="__control"]') as HTMLElement | null)
          ?? (inp.closest('[class*="-control"]') as HTMLElement | null)
          ?? (inp.closest('[role="combobox"]') as HTMLElement | null)
          ?? inp.parentElement?.parentElement as HTMLElement | null;
        if (!trigger) continue;
        try {
          const ok = await clickSelectOption(trigger, mapping.value);
          if (ok) filled++;
        } catch { /* swallow — best effort */ }
        continue;
      }

      // Typeahead text input: if value already matches, skip (re-opening blurs it)
      if (inp.value.trim().toLowerCase() === mapping.value.trim().toLowerCase()) {
        filled++;
        continue;
      }

      const ok = await fillAutocompleteInput(inp, mapping.value);
      if (ok) filled++;
      continue;
    }

    if (!isCustomDropdown(el)) continue;

    try {
      const ok = await clickSelectOption(el, mapping.value);
      if (ok) filled++;
    } catch { /* swallow — best effort */ }
  }

  return filled;
}

function isAutocompleteInput(el: HTMLInputElement): boolean {
  const role = el.getAttribute("role") ?? "";
  if (role === "combobox") return true;
  if (el.hasAttribute("list")) return true;
  if (el.getAttribute("aria-autocomplete")) return true;
  // Greenhouse / Lever style city/location typeaheads often have NO ARIA at
  // all — just a text input whose suggestions appear in a sibling div when
  // the user types. Detect by label so we route to the async handler that
  // can wait for + click the suggestion list.
  if (isLocationField(el)) return true;
  return false;
}

// ── MM/YYYY date picker (click-to-open calendar overlay) ──────────────────────
// Detect inputs whose displayed format is MM/YYYY and that open a popup picker
// rather than accepting typed input. Common in Greenhouse, Lever, custom ATSes.

function isMonthYearPickerInput(el: HTMLInputElement): boolean {
  if (el.tagName !== "INPUT") return false;
  // Type filter: only text/tel/empty inputs can be month-year format-mask pickers
  const t = (el.type ?? "text").toLowerCase();
  if (t !== "text" && t !== "tel" && t !== "") return false;

  const placeholder = (el.placeholder ?? "").trim();
  if (/^M+\s*\/\s*Y+$/i.test(placeholder)) return true;

  // Some platforms put it on data-placeholder
  const dataPh = (el.getAttribute("data-placeholder") ?? "").trim();
  if (/^M+\s*\/\s*Y+$/i.test(dataPh)) return true;

  // aria-label hints
  const aria = (el.getAttribute("aria-label") ?? "").toLowerCase();
  if (/(month.*year|year.*month|month\/year|mm\/yyyy)/.test(aria)) return true;

  // Greenhouse / many ATS render "MM/YYYY" as a styled span overlay. Detect
  // by combination: input within a wrapper that contains the literal "MM/YYYY"
  // text AND the input's resolved label is "From"/"To"/"Start"/"End".
  const wrapper = el.closest("div, span, label") as HTMLElement | null;
  const wrapperHTML = wrapper?.innerHTML?.slice(0, 800) ?? "";
  const wrapperText = wrapper?.textContent?.slice(0, 200) ?? "";

  const haystack = (
    aria + " " + el.id + " " + el.name + " " +
    (el.getAttribute("data-label") ?? "") + " " +
    (el.getAttribute("data-field-id") ?? "")
  ).toLowerCase();

  const looksLikeDate = /\b(from|to|start[\s_-]?date|end[\s_-]?date|start[\s_-]?month|end[\s_-]?month|date)\b/.test(haystack)
    || /\b(from|to|start|end)\b/.test(wrapperText.toLowerCase());

  const showsMmYyyy = /MM\s*\/\s*YYYY/i.test(wrapperHTML) || /MM\s*\/\s*YYYY/i.test(wrapperText);
  if (looksLikeDate && showsMmYyyy) return true;

  // Calendar-icon proximity + date-ish label
  const hasCalIcon = !!wrapper?.querySelector(
    'svg, [class*="calendar" i], [class*="datepicker" i], [class*="date-picker" i], [class*="icon-calendar" i]'
  );
  if (looksLikeDate && hasCalIcon) return true;

  return false;
}

const MONTH_NAMES = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const MONTH_FULL  = ["january","february","march","april","may","june","july","august","september","october","november","december"];

async function fillMonthYearPicker(input: HTMLInputElement, value: string): Promise<boolean> {
  // Accept "MM/YYYY", "M/YYYY", or "YYYY-MM"
  let m = value.match(/^(\d{1,2})\/(\d{4})$/);
  if (!m) {
    const ymd = value.match(/^(\d{4})-(\d{1,2})/);
    if (ymd) m = [value, ymd[2], ymd[1]] as RegExpMatchArray;
  }
  if (!m) return false;

  const targetMonth = parseInt(m[1], 10);
  const targetYear  = parseInt(m[2], 10);
  if (targetMonth < 1 || targetMonth > 12 || targetYear < 1900) return false;

  const formatted = `${String(targetMonth).padStart(2, "0")}/${targetYear}`;
  const isFilledOk = () => {
    const v = input.value.trim();
    if (!v) return false;
    if (/^M+\/Y+$/i.test(v)) return false;       // still placeholder
    return /\d{1,2}[\/\-.]\d{4}/.test(v) || /^\d{6,7}$/.test(v.replace(/\D/g, ""));
  };

  // ── Strategy 1: type each digit (works for format-mask inputs like the
  //    one in the screenshot — masked auto-inserts the slash) ───────────
  if (await typeMonthYearDigits(input, targetMonth, targetYear)) {
    if (isFilledOk()) return true;
  }

  // ── Strategy 2: paste the formatted string in one shot (works for plain
  //    controlled React inputs) ────────────────────────────────────────────
  if (await pasteIntoInput(input, formatted)) {
    if (isFilledOk()) return true;
  }

  // ── Strategy 3: open popup picker, navigate year, click month ────────
  if (await fillViaMonthPicker(input, targetMonth, targetYear)) {
    if (isFilledOk()) return true;
  }

  return false;
}

// Type the 6 digits MMYYYY one character at a time, mimicking real user
// keystrokes. The input's format mask (if present) inserts the slash itself.
async function typeMonthYearDigits(input: HTMLInputElement, month: number, year: number): Promise<boolean> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

  input.focus();
  await wait(50);

  // Select-all + delete to clear any prior value (or placeholder echo)
  try { input.setSelectionRange(0, input.value.length); } catch { /* ignore */ }
  if (input.value && setter) {
    setter.call(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
    await wait(20);
  }

  const digits = `${String(month).padStart(2, "0")}${year}`;  // e.g. "082022"
  for (const char of digits) {
    // beforeinput — some controlled inputs use this to mutate the typed value
    input.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, data: char, inputType: "insertText",
    }));
    // Set value via React-aware native setter (mirror of typed character)
    const newValue = (input.value ?? "") + char;
    if (setter) setter.call(input, newValue);
    else input.value = newValue;
    // input event triggers React onChange and any format mask's reformat pass
    input.dispatchEvent(new InputEvent("input", {
      bubbles: true, cancelable: false, data: char, inputType: "insertText",
    }));
    // Also fire keydown/keyup for libraries that gate logic on key events
    input.dispatchEvent(new KeyboardEvent("keydown", { key: char, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keyup",   { key: char, bubbles: true, cancelable: true }));
    await wait(15);
  }

  await wait(40);
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return /\d{1,2}[\/\-.]\d{4}/.test(input.value);
}

// Paste the full formatted string. Works on most React controlled inputs that
// don't do per-keystroke masking — they accept `insertFromPaste` events.
async function pasteIntoInput(input: HTMLInputElement, text: string): Promise<boolean> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  input.focus();
  try { input.select(); } catch { /* ignore */ }
  await wait(40);

  // Wipe first
  if (setter) setter.call(input, "");
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  await wait(20);

  // beforeinput → set value → input → change
  input.dispatchEvent(new InputEvent("beforeinput", {
    bubbles: true, cancelable: true, data: text, inputType: "insertFromPaste",
  }));
  if (setter) setter.call(input, text);
  else input.value = text;
  input.dispatchEvent(new InputEvent("input", {
    bubbles: true, cancelable: false, data: text, inputType: "insertFromPaste",
  }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(60);
  return /\d{1,2}[\/\-.]\d{4}/.test(input.value);
}

// Click input to open popup picker, navigate year, click month. Last-resort
// strategy for date inputs that genuinely won't accept typed/pasted input.
async function fillViaMonthPicker(input: HTMLInputElement, targetMonth: number, targetYear: number): Promise<boolean> {
  input.focus();
  simulateClick(input);
  await wait(250);

  const picker = findVisibleMonthPicker();
  if (!picker) {
    closeOpenDropdownSafely();
    return false;
  }

  const yearOk = await navigateYearTo(picker, targetYear);
  if (!yearOk) { closeOpenDropdownSafely(); return false; }

  const monthBtn = findMonthButton(picker, targetMonth);
  if (!monthBtn) { closeOpenDropdownSafely(); return false; }

  simulateClick(monthBtn);
  await wait(200);

  if (!input.value.trim()) {
    const okBtn = Array.from(picker.querySelectorAll<HTMLElement>("button"))
      .find((b) => /^(ok|done|apply|confirm|select)$/i.test(b.textContent?.trim() ?? ""));
    if (okBtn) { simulateClick(okBtn); await wait(150); }
  }
  return /\d{1,2}[\/\-.]\d{4}/.test(input.value);
}

function findVisibleMonthPicker(): HTMLElement | null {
  // Look for any container that has 8+ month-name strings visible. The picker
  // grid in the user's screenshot has all 12 months as buttons, but other
  // implementations might show 6 or 8 at a time.
  const allEls = Array.from(document.querySelectorAll<HTMLElement>("div,section,ul,table"));
  for (const el of allEls) {
    if (!isVisible(el)) continue;
    const text = (el.textContent ?? "").toLowerCase();
    const monthHits = MONTH_NAMES.filter((m) => new RegExp(`\\b${m}\\b`).test(text)).length;
    if (monthHits >= 6) {
      // Make sure this is a popover-ish element, not the whole page body
      const rect = el.getBoundingClientRect();
      if (rect.width < 600 && rect.height < 600) return el;
    }
  }
  return null;
}

async function navigateYearTo(picker: HTMLElement, targetYear: number): Promise<boolean> {
  // Cap loop to avoid infinite click chains on broken pickers
  for (let attempt = 0; attempt < 60; attempt++) {
    const currentYear = readPickerYear(picker);
    if (currentYear === null) return false;
    if (currentYear === targetYear) return true;

    const goNext = targetYear > currentYear;
    const navBtn = findYearNavButton(picker, goNext);
    if (!navBtn) return false;
    simulateClick(navBtn);
    await wait(120);
  }
  return false;
}

function readPickerYear(picker: HTMLElement): number | null {
  // Strategy: find a 4-digit year inside the picker's header area
  const headerCandidates = Array.from(picker.querySelectorAll<HTMLElement>("header, [class*='header'], [class*='caption'], [role='heading']"));
  for (const h of headerCandidates) {
    const m = (h.textContent ?? "").match(/\b(19|20)\d{2}\b/);
    if (m) return parseInt(m[0], 10);
  }
  // Fallback: find ANY 4-digit year text in the picker
  const m = (picker.textContent ?? "").match(/\b(19|20)\d{2}\b/);
  return m ? parseInt(m[0], 10) : null;
}

function findYearNavButton(picker: HTMLElement, next: boolean): HTMLElement | null {
  const buttons = Array.from(picker.querySelectorAll<HTMLElement>("button, [role='button']"));
  // Prefer aria-label hits
  const ariaWord = next ? /next|forward|increase|>/i : /prev|previous|back|decrease|</i;
  const txtWord  = next ? /^(>|»|next|forward)$/i : /^(<|«|prev|previous|back)$/i;
  for (const b of buttons) {
    const aria = (b.getAttribute("aria-label") ?? "") + " " + (b.title ?? "");
    if (ariaWord.test(aria)) return b;
    const txt = (b.textContent ?? "").trim();
    if (txtWord.test(txt)) return b;
    // SVG / icon-only — match by class hint
    const cls = b.className ?? "";
    if (typeof cls === "string") {
      if (next && /next|right|forward|increase/i.test(cls)) return b;
      if (!next && /prev|left|back|decrease/i.test(cls)) return b;
    }
  }
  return null;
}

function findMonthButton(picker: HTMLElement, monthIdx1Based: number): HTMLElement | null {
  const targetShort = MONTH_NAMES[monthIdx1Based - 1];
  const targetFull  = MONTH_FULL[monthIdx1Based - 1];
  const candidates = Array.from(picker.querySelectorAll<HTMLElement>('button, [role="button"], [role="gridcell"], [role="option"], td, li, span'))
    .filter((el) => isVisible(el));
  for (const el of candidates) {
    const txt = (el.textContent ?? "").trim().toLowerCase();
    if (txt === targetShort || txt === targetFull) return el;
  }
  // Sometimes month buttons have name="month-N" attribute
  for (const el of candidates) {
    const name = (el.getAttribute("data-month") ?? el.getAttribute("name") ?? "").toString();
    if (name && parseInt(name.replace(/\D/g, ""), 10) === monthIdx1Based) return el;
  }
  return null;
}

// React-Select v5 generates inputs with id="react-select-N-input".
// These are CONTROLLED inputs — their displayed value is managed entirely by
// React-Select's state machine and resets to "" on every blur/close event.
// They cannot hold a free-typed value; the parent trigger div handles selection.
function isReactSelectSearchInput(el: HTMLInputElement): boolean {
  // Official React-Select v5 ID pattern
  if (/^react-select-\d+-input$/.test(el.id)) return true;
  // Class-based detection for custom-styled React-Select forks
  if (el.closest('[class*="__control"]') !== null) return true;
  if (el.closest('[class*="-control"]') !== null && el.getAttribute("role") === "combobox") return true;
  return false;
}

// Type into an autocomplete/typeahead input, then try to select from any
// suggestion list that appears. Falls back to leaving the typed value.
async function fillAutocompleteInput(el: HTMLInputElement, value: string): Promise<boolean> {
  el.focus();
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (nativeSetter) nativeSetter.call(el, value);

  // Dispatch realistic typing events to trigger suggestion fetching
  el.dispatchEvent(new InputEvent("input",  { bubbles: true, data: value, inputType: "insertText" }));
  el.dispatchEvent(new Event("change", { bubbles: true }));

  // Poll for suggestions instead of a fixed wait — exits as soon as they appear
  const suggestions = await pollForOptions(600);

  if (suggestions.length) {
    const target = bestMatch(suggestions, value);
    if (target) {
      simulateClick(target as HTMLElement);
      await wait(80);
      return true;
    }

    // For location/city fields with no exact match: click the first suggestion.
    if (isLocationField(el) && suggestions[0]) {
      simulateClick(suggestions[0] as HTMLElement);
      await wait(80);
      return true;
    }

    // Suggestions appeared but none matched.
    // DO NOT fire Tab or blur here — React-Select's onBlur handler resets the
    // input to "" which is the "field gets cleared" bug the user sees.
    // Close the open menu by simulating an outside click on the document body,
    // then immediately restore the typed value so it survives the React reset.
    closeOpenDropdownSafely(el);
    await wait(60);
    // Restore value in case React-Select reset it during close
    const nativeSetterRestore = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (nativeSetterRestore && el.value !== value) {
      nativeSetterRestore.call(el, value);
    }
    return false; // value typed but no option selected — caller knows to leave it
  }

  // No suggestions appeared at all — value is already set from nativeSetter above.
  // DO NOT dispatch blur — React-Select resets on blur when no option is selected.
  // The value stays as typed; the form will use whatever is in the input.
  return true;
}

function isLocationField(el: HTMLInputElement): boolean {
  const combined = [
    el.getAttribute("aria-label") ?? "",
    el.getAttribute("placeholder") ?? "",
    el.name ?? "",
    (() => {
      if (!el.id) return "";
      try { return document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`)?.innerText ?? ""; }
      catch { return ""; }
    })(),
  ].join(" ");
  return /city|location|locality|town|suburb|residence/i.test(combined);
}

// After filling a hidden native <select>, find and interact with the visual wrapper
// so Choices.js / Select2 / similar libraries update their displayed text.
function tryUpdateCustomSelectUI(sel: HTMLSelectElement, value: string): void {
  // Walk up a few levels looking for a Choices.js / Select2 / generic wrapper
  let node: HTMLElement | null = sel.parentElement;
  for (let i = 0; i < 4; i++) {
    if (!node) break;
    const trigger = node.querySelector<HTMLElement>(
      '[class*="choices__inner"], [class*="select2-selection"], ' +
      '[class*="select-trigger"], [class*="select--input"], ' +
      '[class*="custom-select"], .select-trigger, [aria-haspopup]'
    );
    if (trigger && isVisible(trigger)) {
      simulateClick(trigger);
      // On Workday, Tab+blur on a custom-select wrapper triggers auto-save
      // which can force a page refresh on session-token mismatch. Skip them.
      if (!isWorkday()) {
        setTimeout(() => {
          trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
          trigger.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
        }, 60);
      }
      return;
    }
    node = node.parentElement;
  }
}

// ── Custom dropdown detection ────────────────────────────────────────────────

export function isCustomDropdown(el: HTMLElement): boolean {
  // Native selects and all input/textarea elements fill directly — never click-to-open.
  if (el.tagName === "SELECT" || el.tagName === "INPUT" || el.tagName === "TEXTAREA") return false;
  const role = el.getAttribute("role") ?? "";
  if (role === "combobox" || role === "listbox") return true;
  const popup = el.getAttribute("aria-haspopup") ?? "";
  if (popup === "listbox" || popup === "true") return true;
  if (el.hasAttribute("aria-expanded") && (el.tagName === "BUTTON" || role === "button")) return true;
  return false;
}

async function clickSelectOption(trigger: HTMLElement, value: string): Promise<boolean> {
  // ── STEP 1: Aggressively close any menu still open from previous iteration ──
  // React-Select close animations take 150-300ms. If we click trigger N+1 while
  // trigger N's menu is still mid-close, N+1's click can be absorbed by N's
  // outside-click handler — and our pollForOptions then captures N's stale
  // options (off-by-one bug).
  closeOpenDropdownSafely();
  await waitForNoOpenMenu(600);

  // ── STEP 2: Clear stale input value so React-Select doesn't filter options ──
  // If the inner input has a leftover value (from native value setter or prev
  // run), React-Select treats it as a search query and may hide all real options.
  const innerInput = trigger.querySelector<HTMLInputElement>('input[type="text"], input:not([type])');
  if (innerInput && innerInput.value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(innerInput, "");
    innerInput.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
    await wait(40);
  }

  // ── STEP 3: Scroll trigger into view so click lands correctly ──────────────
  try { trigger.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }); } catch { /* old browser */ }
  await wait(40);

  // ── STEP 4: Click the trigger to open ITS menu ────────────────────────────
  trigger.focus();
  simulateClick(trigger);
  // Small wait so React processes the click before we start polling — prevents
  // capturing leftover DOM elements from the previous menu's transition.
  await wait(60);

  let optionEls = await pollForOptions(500);

  // Strategy 2: pointer events (React-Select needs pointerdown in some builds)
  if (!optionEls.length) {
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    trigger.dispatchEvent(new PointerEvent("pointerup",   { bubbles: true, cancelable: true, button: 0 }));
    optionEls = await pollForOptions(350);
  }

  // Strategy 3: keyboard ArrowDown (ARIA listbox / Headless UI)
  if (!optionEls.length) {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, keyCode: 40 }));
    optionEls = await pollForOptions(250);
  }

  // Strategy 4: TYPEAHEAD — type the value to trigger async suggestion fetch
  if (!optionEls.length) {
    const inner = trigger.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')
      ?? (trigger.tagName === "INPUT" ? trigger as HTMLInputElement : null);
    if (inner) {
      inner.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      const probe = value.length > 6 ? value.slice(0, 6) : value;
      if (setter) setter.call(inner, probe);
      inner.dispatchEvent(new InputEvent("input", { bubbles: true, data: probe, inputType: "insertText" }));
      optionEls = await pollForOptions(900);
    }
  }

  if (!optionEls.length) {
    closeOpenDropdownSafely(trigger);
    return false;
  }

  const target = bestMatch(optionEls, value);
  if (!target) {
    closeOpenDropdownSafely(trigger);
    return false;
  }

  simulateClick(target as HTMLElement);

  // Wait for the menu to fully close after selection. Without this, the next
  // dropdown's click gets absorbed by THIS menu's lingering close handler.
  // Poll for menu to disappear from DOM rather than fixed wait — usually < 150ms,
  // but on slower forms can take up to 400ms.
  await waitForNoOpenMenu(500);
  await wait(60);  // extra buffer for React state to commit
  return true;
}

// Workday detection: Workday forms live on myworkdayjobs.com / wd*.myworkday
// subdomains and use data-automation-id attributes pervasively. On Workday we
// MUST avoid document-level Escape (dismisses application modals → page reload)
// and Tab+blur cascades (trigger auto-save which forces refresh on 401).
export function isWorkday(): boolean {
  try {
    const host = location.hostname.toLowerCase();
    if (/myworkdayjobs\.com|myworkday\.com/.test(host)) return true;
    // DOM signature for custom-domain Workday tenants.
    // Workday exclusively uses a "wd-" prefix on its data-automation-id values
    // (e.g. "wd-TextInput", "wd-Select", "wd-ApplicationQuestion").
    // The generic [data-automation-id] check was too broad — iCIMS, Angular
    // Material, and testing frameworks also set data-automation-id, which
    // falsely triggered Workday mode (skipped Escape, used 2500ms wait, etc.).
    if (document.querySelector('[data-automation-id^="wd-"]')) return true;
    return false;
  } catch { return false; }
}

// Close any open dropdown/menu safely WITHOUT triggering React-Select's state reset.
// On Workday: only outside-mousedown (no document-level Escape) to avoid modal dismiss.
// On other sites: Escape + outside mousedown for maximum compatibility.
export function closeOpenDropdownSafely(_trigger?: HTMLElement): void {
  const onWorkday = isWorkday();

  // Strategy 1: Escape key — SKIP on Workday (would close the application modal)
  if (!onWorkday) {
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent("keyup",   { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
    } catch { /* ignore */ }
  }
  // Strategy 2: outside mousedown — safe everywhere, primary React-Select trigger
  try {
    const neutral = document.createElement("span");
    neutral.style.cssText = "position:fixed;top:-9999px;left:-9999px";
    document.body.appendChild(neutral);
    neutral.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    neutral.dispatchEvent(new MouseEvent("mouseup",   { bubbles: true, cancelable: true }));
    document.body.removeChild(neutral);
  } catch { /* ignore */ }
}

// Poll until no dropdown menu is currently open (no visible [role=option] elements).
// Critical between consecutive dropdown operations: without this, dropdown N+1's
// scrape captures dropdown N's still-fading options.
export async function waitForNoOpenMenu(maxMs = 600): Promise<boolean> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const visibleOptions = findOpenOptions();
    if (visibleOptions.length === 0) return true;
    await wait(40);
  }
  return false;  // timed out — menu still open
}

// Full pointer→mouse event sequence that React synthetic event system responds to.
// React-Select and most React dropdowns fire selection on mousedown, not click.
export function simulateClick(el: HTMLElement): void {
  const opts = { bubbles: true, cancelable: true, button: 0, buttons: 1 } as const;
  el.dispatchEvent(new PointerEvent("pointerover",  { ...opts }));
  el.dispatchEvent(new PointerEvent("pointerenter", { ...opts, bubbles: false }));
  el.dispatchEvent(new MouseEvent("mouseover",      { ...opts }));
  el.dispatchEvent(new MouseEvent("mouseenter",     { ...opts, bubbles: false }));
  el.dispatchEvent(new PointerEvent("pointerdown",  { ...opts }));
  el.dispatchEvent(new MouseEvent("mousedown",      { ...opts }));
  el.dispatchEvent(new PointerEvent("pointerup",    { ...opts }));
  el.dispatchEvent(new MouseEvent("mouseup",        { ...opts }));
  el.dispatchEvent(new MouseEvent("click",          { ...opts }));
}

function bestMatch(options: Element[], value: string): Element | undefined {
  // Normalize once for everything: collapse whitespace, lowercase, strip outer punctuation.
  // This is critical now that the AI is fed scraped options — those scrapes can include
  // hidden newlines / non-breaking spaces / decorative emoji / asterisks for required fields.
  const norm = (s: string): string => s
    .replace(/ /g, " ")           // non-breaking space → regular space
    .replace(/[​-‍﻿]/g, "") // zero-width chars
    .replace(/\s+/g, " ")
    .replace(/^\W+|\W+$/g, "")         // strip leading/trailing punctuation
    .toLowerCase()
    .trim();

  const valueN = norm(value);
  const text = (o: Element) => norm(o.textContent ?? "");

  // ── Tier 1: exact match (after normalization) ──────────────────────────────
  let m = options.find((o) => text(o) === valueN);
  if (m) return m;

  // ── Tier 1.5: yes/no SEMANTIC match (replaces AI sentence-matching) ───────
  // When candidate value is "yes"/"no" but options are full sentences, pick the
  // option matching the polarity. e.g. value "no" + opt "No, I do not have a
  // disability" → match. value "yes" + opt "I am legally authorized" → match.
  if (/^(yes|no)$/.test(valueN)) {
    const YES_PATTERNS = [
      /^yes\b/i,
      /^i\s+(am|do|have|will|can)\b(?!\s+not)/i,
      /^i'?m\b(?!\s+not)/i,
      /^sure\b/i, /^absolutely\b/i, /^certainly\b/i, /^of\s+course\b/i,
      /^true\b/i, /^correct\b/i, /^agree\b/i, /^accept\b/i, /^confirm\b/i,
      /\bauthoriz/i,
    ];
    const NO_PATTERNS = [
      /^no\b/i,
      /^i\s+(am\s+not|do\s+not|don'?t|haven'?t|won'?t|can'?t|cannot)\b/i,
      /^i'?m\s+not\b/i,
      /^never\b/i, /^false\b/i, /^incorrect\b/i, /^disagree\b/i, /^decline\b/i,
      /^n\/a\b/i, /^not\s+(applicable|authorized|eligible)/i,
      /\bnot\s+a\s+protected/i,
      /\bdo\s+not\s+(have|wish|want)\b/i,
    ];
    const patterns = valueN === "yes" ? YES_PATTERNS : NO_PATTERNS;
    m = options.find((o) => patterns.some((p) => p.test(text(o))));
    if (m) return m;
  }

  // ── Tier 1.6: prefer-not-to-answer / decline-to-self-identify semantics ───
  if (/prefer[\s_-]?not|decline|self[\s_-]?identif|do\s+not\s+wish|rather\s+not/i.test(valueN)) {
    m = options.find((o) => /prefer[\s_-]?not|decline|self[\s_-]?identif|do\s+not\s+wish|don'?t\s+wish|rather\s+not/i.test(text(o)));
    if (m) return m;
  }

  // ── Tier 2: option text contains the value as a whole word ────────────────
  // Handles "Yes, I am authorized" matching value "yes"
  const valueWordRe = new RegExp(`\\b${valueN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  m = options.find((o) => valueWordRe.test(text(o)));
  if (m) return m;

  // ── Tier 3: value contains option text as whole word ──────────────────────
  // Handles AI returning "Bachelor of Technology" matching option "Bachelor"
  m = options.find((o) => {
    const t = text(o);
    if (t.length < 2) return false;
    const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    return re.test(valueN);
  });
  if (m) return m;

  // ── Tier 4: first-word match (handles "Yes, I confirm" ↔ "yes") ──────────
  const valueFirstWord = valueN.split(/[\s,(]/)[0];
  if (valueFirstWord.length >= 2) {
    m = options.find((o) => text(o).split(/[\s,(]/)[0] === valueFirstWord);
    if (m) return m;
  }

  // ── Tier 5: any significant word overlap (≥4 chars) ───────────────────────
  const sigWords = valueN.split(/\s+/).filter((w) => w.length >= 4);
  if (sigWords.length) {
    let best: Element | undefined;
    let bestScore = 0;
    for (const o of options) {
      const t = text(o);
      const score = sigWords.filter((w) => t.includes(w)).length;
      if (score > bestScore) {
        bestScore = score;
        best = o;
      }
    }
    if (bestScore > 0) return best;
  }

  // ── Tier 6: degree-abbreviation map (last resort) ─────────────────────────
  // Resumes commonly use abbreviations ("B.Tech", "M.Tech", "MBA", "MPC",
  // "MEC") that aren't full strings in any dropdown option but still have a
  // canonical equivalent. Map them to their typical degree-level option.
  const DEGREE_MAP: Record<string, RegExp> = {
    "b.tech":      /^bachelor|^b\.?\s?tech|^b\.?e\.?\b|engineer/i,
    "btech":       /^bachelor|^b\.?\s?tech|^b\.?e\.?\b|engineer/i,
    "b.e":         /^bachelor|^b\.?e\.?|engineer/i,
    "be":          /^bachelor|^b\.?e\.?|engineer/i,
    "b.sc":        /^bachelor|science/i,
    "bsc":         /^bachelor|science/i,
    "b.com":       /^bachelor|commerce/i,
    "ba":          /^bachelor|\barts\b/i,
    "m.tech":      /^master|^m\.?\s?tech|engineer/i,
    "mtech":       /^master|^m\.?\s?tech|engineer/i,
    "m.e":         /^master|^m\.?e\.?|engineer/i,
    "me":          /^master|^m\.?e\.?|engineer/i,
    "m.sc":        /^master|science/i,
    "msc":         /^master|science/i,
    "mba":         /^master|business/i,
    "phd":         /^doctor|phd|^ph\.?d/i,
    "intermediate":/high\s*school|gymnasium|secondary|12th|hsc/i,
    "mpc":         /high\s*school|secondary|12th|hsc/i,
    "mec":         /high\s*school|secondary|12th|hsc/i,
    "ssc":         /high\s*school|secondary|10th|ssc/i,
    "10th":        /high\s*school|secondary|10th|ssc/i,
    "12th":        /high\s*school|secondary|12th|hsc/i,
  };
  const valueLower = valueN.toLowerCase();
  for (const [abbrev, re] of Object.entries(DEGREE_MAP)) {
    if (valueLower.includes(abbrev)) {
      const found = options.find((o) => re.test(text(o)));
      if (found) return found;
    }
  }

  return undefined;
}

export function findOpenOptions(): Element[] {
  // Ordered from most-specific to most-generic.
  // Greenhouse uses React-Select v5; Lever uses custom ul/li; Workday uses ARIA listbox.
  const selectors = [
    // ── React-Select v5 (Greenhouse, many React ATS) ──────────────────────────
    // Options get id="react-select-X-option-Y" — most reliable Greenhouse selector.
    '[id^="react-select-"][id*="-option-"]',
    // React-Select renders menu in a portal; options always have role="option".
    // Must check BOTH the listbox parent (v3/v4) and standalone (v5 portal).
    '[role="listbox"] [role="option"]',
    '[role="option"]',
    // Class-based fallback — use *contains* not $ends-with so multi-class elements match.
    '[class*="-menu"] [class*="-option"]',
    '[class*="__menu"] [class*="__option"]',
    '[class*="MenuList"] [class*="option"]',
    // ── ARIA standard (Workday, LinkedIn, iCIMS) ──────────────────────────────
    '[role="listbox"] li',
    '[role="menu"] [role="menuitem"]',
    // ── Headless UI / Radix / Floating UI (Ashby, modern stacks) ─────────────
    '[data-headlessui-state] [role="option"]',
    '[data-radix-popper-content-wrapper] [role="option"]',
    '[data-floating-ui-portal] [role="option"]',
    // ── Generic dropdown lists ────────────────────────────────────────────────
    '.dropdown-menu li:not(.disabled)',
    '.dropdown-item',
    '[class*="dropdown"] li[class*="item"]',
    '[class*="dropdown"] li[class*="option"]',
    '[class*="suggestion"] li',
    '[class*="autocomplete"] li',
    '[class*="suggestion"] div[role="option"]',
    '[class*="suggestion"] [class*="item"]',
    '[class*="typeahead"] li, [class*="typeahead"] div[class*="item"]',
    // ── Lever / BambooHR / SmartRecruiters ───────────────────────────────────
    'ul[class*="options"] li',
    'ul[class*="list"] li[class*="item"]',
    // ── Greenhouse city/location dropdown (custom suggestion list) ───────────
    // No standard ARIA on the items — they're plain <li> or <div> inside an
    // absolutely-positioned container that appears below the input.
    'ul[id*="listbox"] li, ul[class*="result"] li',
    'div[class*="result"] li, div[class*="result"] [class*="row"]',
    // ── Last resort: any visible aria-selected item ───────────────────────────
    '[aria-selected]',
  ];

  // React-Select shows "No options" / "No matches" / "Loading..." as a
  // placeholder element (often with role="option" itself) when its filter
  // hides all real options. We must NOT treat these as selectable options —
  // the "No" prefix would falsely match against AI values like "No, I am not".
  const PLACEHOLDER_TEXT_RE = /^(no\s+options?|no\s+matches?|no\s+results?|loading|searching|type\s+to\s+search|start\s+typing)/i;

  for (const sel of selectors) {
    try {
      const els = Array.from(document.querySelectorAll(sel)).filter((e) => {
        if (!isVisible(e as HTMLElement)) return false;
        const text = e.textContent?.trim() ?? "";
        if (text.length === 0) return false;
        if (PLACEHOLDER_TEXT_RE.test(text)) return false;
        // Also filter "noOptionsMessage" containers by class (React-Select v5)
        const cls = (e as HTMLElement).className ?? "";
        if (typeof cls === "string" && /noOptions|no-options|no_options|notice|placeholder/i.test(cls)) return false;
        return true;
      });
      if (els.length > 0) return els;
    } catch { /* ignore invalid selectors on edge-case DOMs */ }
  }
  return [];
}

function isVisible(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) < 0.1) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// ── Synchronous element fill ──────────────────────────────────────────────────

function fillElement(el: HTMLElement, value: string): boolean {
  const tag = el.tagName.toLowerCase();

  try {
    if (tag === "select") return fillSelect(el as HTMLSelectElement, value);
    if (tag === "input" && (el as HTMLInputElement).type === "checkbox") return fillCheckbox(el as HTMLInputElement, value);
    if (tag === "textarea" || tag === "input") return fillInput(el as HTMLInputElement | HTMLTextAreaElement, value);
    if (el.getAttribute("contenteditable") === "true") return fillContentEditable(el, value);
  } catch (err) {
    console.warn("[FillR] Fill error on", el.id, err);
  }
  return false;
}

// ── Checkbox ─────────────────────────────────────────────────────────────────

function fillCheckbox(el: HTMLInputElement, value: string): boolean {
  const shouldCheck = /^(true|yes|1|on)$/i.test(value.trim());
  if (el.checked === shouldCheck) return true;
  el.focus();
  el.click();
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// ── Input / Textarea ─────────────────────────────────────────────────────────

function fillInput(el: HTMLInputElement | HTMLTextAreaElement, value: string): boolean {
  const inputType = (el as HTMLInputElement).type?.toLowerCase() ?? "text";

  let fillValue = value;
  if (inputType === "date")  fillValue = toISODate(value)  || value;
  if (inputType === "month") fillValue = toISOMonth(value) || value;

  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

  el.focus();
  if (nativeSetter) {
    nativeSetter.call(el, fillValue);
  } else {
    el.value = fillValue;
  }

  // Full event sequence — React needs InputEvent with data + inputType to update state.
  // Plain Event("input") is ignored by React 16+ controlled components.
  // NOTE: Do NOT fire fake keydown/keyup — it triggers form validators and can flash/clear fields.
  el.dispatchEvent(new InputEvent("input",  { bubbles: true, data: fillValue, inputType: "insertText" }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur",  { bubbles: true }));

  // Second pass: React sometimes needs value re-set after its re-render cycle
  setTimeout(() => {
    if (el.value !== fillValue && nativeSetter) {
      nativeSetter.call(el, fillValue);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: fillValue, inputType: "insertText" }));
    }
  }, 50);

  return true;
}

// "MM/YYYY" → "YYYY-MM-01" for type="date" inputs
function toISODate(v: string): string {
  const m = v.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}-01`;
  if (/^\d{4}$/.test(v)) return `${v}-01-01`;
  return "";
}

// "MM/YYYY" → "YYYY-MM" for type="month" inputs
function toISOMonth(v: string): string {
  const m = v.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  return "";
}

// ── Native Select ────────────────────────────────────────────────────────────

function fillSelect(el: HTMLSelectElement, value: string): boolean {
  const lower = value.toLowerCase().trim();
  // Exclude placeholder options (no value, or "select one" text)
  const opts = Array.from(el.options).filter(
    (o) => o.value !== "" && !/^(select one|select|--|choose|none|---)/i.test(o.text.trim())
  );

  // 1. Exact text match
  let matched = opts.find((o) => o.text.toLowerCase().trim() === lower);

  // 1.5. Yes/no semantic match (replaces AI sentence-mapping for native selects)
  if (!matched && /^(yes|no)$/.test(lower)) {
    const YES_RE = /^yes\b|^i\s+(am|do|have|will|can)\b(?!\s+not)|^i'?m\b(?!\s+not)|^sure\b|^true\b|^correct\b|^agree\b|^accept\b|^confirm\b|\bauthoriz/i;
    const NO_RE  = /^no\b|^i\s+(am\s+not|do\s+not|don'?t|haven'?t|won'?t|can'?t|cannot)\b|^i'?m\s+not\b|^never\b|^false\b|^decline\b|^n\/a\b|^not\s+(applicable|authorized)|\bnot\s+a\s+protected|\bdo\s+not\s+(have|wish)/i;
    const re = lower === "yes" ? YES_RE : NO_RE;
    matched = opts.find((o) => re.test(o.text.trim()));
  }

  // 1.6. prefer-not-to-answer semantics
  if (!matched && /prefer[\s_-]?not|decline|self[\s_-]?identif|do\s+not\s+wish/i.test(lower)) {
    matched = opts.find((o) => /prefer[\s_-]?not|decline|self[\s_-]?identif|do\s+not\s+wish|rather\s+not/i.test(o.text));
  }

  // 2. Option text contains the value
  if (!matched) matched = opts.find((o) => o.text.toLowerCase().includes(lower));
  // 3. Value string contains the option text
  if (!matched) matched = opts.find((o) => lower.includes(o.text.toLowerCase().trim()));
  // 4. First-word match ("Yes, I am authorized" vs "yes")
  if (!matched) matched = opts.find((o) => o.text.toLowerCase().split(/[\s,.(]/)[0] === lower.split(/[\s,.(]/)[0]);

  if (!matched) return false;

  el.focus();
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (nativeSetter) {
    nativeSetter.call(el, matched.value);
  } else {
    el.value = matched.value;
    el.selectedIndex = Array.from(el.options).indexOf(matched);
  }

  // React 16+ needs InputEvent; Angular/Vue/vanilla need plain change event.
  el.dispatchEvent(new Event("input",  { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));

  // For custom dropdown libraries (Choices.js, Select2): trigger their update hook.
  // Many listen to a native "change" event on the hidden <select> and sync their UI.
  el.dispatchEvent(new CustomEvent("change", { bubbles: true, detail: { value: matched.value } }));

  return true;
}

// ── ContentEditable ──────────────────────────────────────────────────────────

function fillContentEditable(el: HTMLElement, value: string): boolean {
  el.focus();
  el.innerText = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  return true;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Poll every 50 ms until options appear or maxMs elapses — much faster than
// a fixed sleep because most dropdowns open in < 150 ms on a modern page.
export async function pollForOptions(maxMs: number): Promise<Element[]> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const opts = findOpenOptions();
    if (opts.length > 0) return opts;
    await wait(50);
  }
  return [];
}

// ── Resume auto-upload ────────────────────────────────────────────────────────

export async function uploadResumeToForm(base64: string, fileName: string, mimeType: string): Promise<boolean> {
  // No file input on this page — common on multi-step wizards (later wizard
  // steps don't have one). Silent skip, not an error.
  const initialInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  if (initialInputs.length === 0) return false;

  // ── Strategy 0: inject via service worker into PAGE's MAIN JS world ───────
  // Content scripts run in an isolated JS world; Object.defineProperty on the
  // file input there is invisible to the page's React code. executeScript with
  // world:"MAIN" bypasses this so React's onChange / onDrop handlers see the file.
  try {
    const mainRes = await chrome.runtime.sendMessage({
      type: "INJECT_FILE",
      payload: { base64, fileName, mimeType },
    }) as { ok: boolean; strategy?: string; reason?: string } | null;

    if (mainRes?.ok) {
      await wait(400);
      return true;
    }
  } catch { /* fall through to content-script strategies */ }

  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  const blob = new Blob([bytes], { type: mimeType });
  const file = new File([blob], fileName, { type: mimeType });

  // Build a persistent DataTransfer — we keep dt in scope so files aren't GC'd
  const dt = new DataTransfer();
  dt.items.add(file);

  // ── Helper: inject files into a file input and fire all relevant events ───
  function injectIntoInput(inp: HTMLInputElement): boolean {
    try {
      // Override files on the INSTANCE (not prototype) so it survives React reads
      Object.defineProperty(inp, "files", { value: dt.files, configurable: true, writable: true });
    } catch { /* ignore */ }

    // Strategy A: React fiber — walk up the fiber tree looking for onChange.
    // react-dropzone attaches onChange on the input fiber (v12+) or on a parent.
    type FiberNode = { memoizedProps?: Record<string, unknown>; pendingProps?: Record<string, unknown>; return?: FiberNode | null };
    const fiberKey = Object.keys(inp).find(k =>
      k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance") || k.startsWith("_reactFiber")
    );
    if (fiberKey) {
      let node = (inp as Record<string, unknown>)[fiberKey] as FiberNode | null;
      for (let depth = 0; depth < 30 && node; depth++) {
        const props = node.memoizedProps ?? node.pendingProps;
        const onChange = props?.["onChange"] as ((e: unknown) => void) | undefined;
        if (onChange) {
          try {
            onChange({ target: inp, currentTarget: inp, preventDefault: () => {}, stopPropagation: () => {}, bubbles: true });
            return true;
          } catch { /* try next */ }
        }
        const onDrop = props?.["onDrop"] as ((e: unknown) => void) | undefined;
        if (onDrop) {
          try {
            onDrop({ dataTransfer: dt, preventDefault: () => {}, stopPropagation: () => {}, target: inp });
            return true;
          } catch { /* try next */ }
        }
        node = node.return ?? null;
      }
    }

    // Strategy B: standard DOM events that react-dropzone also listens for
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    inp.dispatchEvent(new InputEvent("input", { bubbles: true }));
    return (inp.files?.length ?? 0) > 0;
  }

  // ── Helper: drag-and-drop on a container element ─────────────────────────
  // Returns true only if we can verify the drop was accepted (file input got files
  // OR an "uploading" indicator appeared in the DOM).
  async function dragDropOn(el: HTMLElement): Promise<boolean> {
    try {
      el.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
      el.dispatchEvent(new DragEvent("dragover",  { bubbles: true, cancelable: true, dataTransfer: dt }));
      await wait(60);
      el.dispatchEvent(new DragEvent("drop",      { bubbles: true, cancelable: true, dataTransfer: dt }));
      // Wait briefly for the app to process the drop
      await wait(250);
      // Verify: check if any file input on the page now has files, or if a
      // progress/upload indicator appeared in the DOM near the drop target.
      const fileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
      const anyHasFiles = fileInputs.some(inp => (inp.files?.length ?? 0) > 0);
      if (anyHasFiles) return true;
      const nearbyText = (el.parentElement?.textContent ?? "").toLowerCase();
      if (/uploading|processing|attach|added/.test(nearbyText)) return true;
      return false; // drop fired but no evidence it was handled
    } catch { return false; }
  }

  // ── Strategy 1: target the file input directly ────────────────────────────
  const fileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  const resumeInput = fileInputs.find(isResumeUploadInput) ?? fileInputs[0];

  if (resumeInput) {
    const ok = injectIntoInput(resumeInput);
    if (ok) {
      await wait(200);
      return true;
    }

    // Strategy 1c: walk UP ancestors from input and try drag-drop on each.
    // react-dropzone's rootRef is a div 2-5 levels above the input.
    // Only try elements that look like drop targets (tabIndex, role, or dropzone class).
    let ancestor: HTMLElement | null = resumeInput.parentElement;
    for (let i = 0; i < 6 && ancestor && ancestor !== document.body; i++) {
      const isLikelyDropzone =
        ancestor.getAttribute("tabindex") !== null ||
        /drop|zone|upload|attach/i.test(ancestor.className) ||
        ancestor.getAttribute("role") === "button" ||
        ancestor.hasAttribute("ondrop") ||
        ancestor.hasAttribute("data-react-dropzone-root");
      if (isLikelyDropzone) {
        const ok2 = await dragDropOn(ancestor);
        if (ok2) return true;
      }
      ancestor = ancestor.parentElement;
    }
  }

  // ── Strategy 2: find a dedicated dropzone container and drop on it ────────
  const dropzone = findResumeDropzone();
  if (dropzone) {
    const ok = await dragDropOn(dropzone);
    if (ok) return true;
  }

  // ── Strategy 3: find ALL drop-capable ancestors of ALL file inputs ────────
  for (const inp of fileInputs) {
    let node: HTMLElement | null = inp.parentElement;
    for (let i = 0; i < 10 && node && node !== document.body; i++) {
      const ok = await dragDropOn(node);
      if (ok) return true;
      node = node.parentElement;
    }
  }

  return !!resumeInput; // best effort — user may need to attach manually
}

// Find the most likely resume dropzone — a visible droppable area near "Resume/CV" text.
function findResumeDropzone(): HTMLElement | null {
  const resumePattern = /\bresume\b|(?<!\w)cv(?!\w)|curriculum|upload|attach/i;
  const coverPattern  = /cover[\s_-]?letter/i;

  // Strategy A: find any "Attach" / "Upload Resume" button and use its container.
  // Greenhouse renders: <section>[Resume/CV heading]<div>[Attach btn][Dropbox btn]…</div></section>
  const attachBtns = Array.from(document.querySelectorAll<HTMLElement>("button,a,[role='button']"))
    .filter((b) => isVisible(b) && /^attach$/i.test(b.textContent?.trim() ?? ""));
  for (const btn of attachBtns) {
    // Walk up to find the nearest container that also contains a file input or dropzone marker
    let node: HTMLElement | null = btn.parentElement;
    for (let i = 0; i < 6; i++) {
      if (!node) break;
      const txt = node.textContent ?? "";
      if (coverPattern.test(txt)) break;       // wrong section
      if (resumePattern.test(txt)) return node; // resume section container
      node = node.parentElement;
    }
  }

  // Strategy B: explicit dropzone selectors
  const candidates = [
    '[data-react-dropzone-root]',
    '[class*="dropzone"]', '[class*="drop-zone"]', '[class*="drop_zone"]',
    '[class*="upload-area"]', '[class*="file-upload"]', '[class*="resume-upload"]',
    '[class*="FileDropzone"]', '[class*="DragDrop"]',
    '[aria-label*="resume" i]', '[aria-label*="upload" i]',
    '[data-droppable]',
  ];

  for (const sel of candidates) {
    try {
      const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(isVisible);
      for (const el of els) {
        const text = el.textContent ?? "";
        if (coverPattern.test(text)) continue;
        if (resumePattern.test(text) || resumePattern.test(el.getAttribute("aria-label") ?? "")) return el;
      }
    } catch { /* ignore */ }
  }

  // Strategy C: heading-based section search
  const allDivs = Array.from(document.querySelectorAll<HTMLElement>("div,section,aside"));
  for (const div of allDivs) {
    const heading = div.querySelector("h1,h2,h3,h4,h5,h6,legend,[role='heading'],label,p");
    if (!heading) continue;
    const headingText = heading.textContent ?? "";
    if (!resumePattern.test(headingText) || coverPattern.test(headingText)) continue;
    const dropChild = div.querySelector<HTMLElement>('[class*="drop"],[class*="upload"],[class*="attach"]');
    if (dropChild && isVisible(dropChild)) return dropChild;
    if (isVisible(div)) return div;
  }

  return null;
}

function isResumeUploadInput(inp: HTMLInputElement): boolean {
  const resumePattern = /\bresume\b|(?<!\w)cv(?!\w)|curriculum|vitae/i;
  const coverPattern  = /cover[\s_-]?letter/i;

  const id        = inp.id ?? "";
  const name      = inp.name ?? "";
  const ariaLabel = inp.getAttribute("aria-label") ?? "";
  const accept    = inp.accept ?? "";

  // Greenhouse sets id="resume" and id="cover_letter" — check id/name first, most reliable.
  if (coverPattern.test(id) || coverPattern.test(name)) return false;
  if (resumePattern.test(id) || resumePattern.test(name)) return true;

  const labelEl = id
    ? (() => { try { return document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`); } catch { return null; } })()
    : null;
  const labelText = labelEl?.innerText ?? "";

  const sectionLabel = getNearestSectionLabel(inp);

  if (coverPattern.test(sectionLabel) || coverPattern.test(labelText) || coverPattern.test(ariaLabel)) return false;
  if (resumePattern.test(labelText) || resumePattern.test(ariaLabel)) return true;
  if (resumePattern.test(sectionLabel)) return true;

  if (/pdf|doc|docx/i.test(accept) && !inp.multiple && !sectionLabel) return true;

  return false;
}

// Walk up ancestor chain, checking previous siblings for a label-like heading.
// Returns the text of the first candidate found, or "" if none.
function getNearestSectionLabel(inp: HTMLInputElement): string {
  let node: HTMLElement | null = inp.parentElement;
  for (let depth = 0; depth < 6; depth++) {
    if (!node) break;
    const parent = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children) as HTMLElement[];
      const idx = siblings.indexOf(node);
      for (let i = idx - 1; i >= 0; i--) {
        const sib = siblings[i];
        if (sib.querySelector('input[type="file"]')) continue;
        const t = sib.innerText?.trim() ?? "";
        if (t && t.length >= 2 && t.length <= 150) return t;
      }
    }
    node = node.parentElement;
  }
  return "";
}
