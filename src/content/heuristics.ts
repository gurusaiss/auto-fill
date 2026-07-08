import type { SerializedField } from "../shared/types";

let fieldCounter = 0;

export function extractFieldInfo(el: HTMLElement): SerializedField | null {
  const tag = el.tagName.toLowerCase();
  const inputEl = el as HTMLInputElement;

  const isCustomDrop = isCustomDropdownEl(el);
  const type = isCustomDrop
    ? "select"
    : tag === "input"
    ? (inputEl.type || "text").toLowerCase()
    : tag;
  const isFileUpload = type === "file";

  if (!el.id) el.id = `galaxy-field-${++fieldCounter}`;

  const label = resolveLabel(el).replace(/\s*[*†‡✱•]\s*$/, "").trim();
  const placeholder = isCustomDrop
    ? (el.getAttribute("data-placeholder") ?? el.textContent?.trim() ?? "")
    : (inputEl.placeholder ?? "");
  // Cover common ATS data attributes: Workday, Lever, Ashby, iCIMS, Greenhouse, etc.
  const name = inputEl.name
    ?? el.getAttribute("data-automation-id")
    ?? el.getAttribute("data-field-id")
    ?? el.getAttribute("data-label")
    ?? el.getAttribute("data-testid")
    ?? "";
  const ariaLabel = el.getAttribute("aria-label") ?? "";

  if (!label && !placeholder && !name && !ariaLabel && !isFileUpload) return null;

  let options: string[] | undefined;
  if (tag === "select") {
    // Filter out placeholder rows like "Please select", "-- Choose --",
    // "(Select an option)", "None selected" — these aren't real choices and
    // would otherwise leak into bestMatch as false candidates (e.g. BambooHR
    // ships every <select> with a "Please select" first option).
    const PLACEHOLDER_RE = /^(please\s+)?(select|choose|pick)(\s+(one|an?\s+option|a\s+\w+))?[\s.…:()-]*$|^[-–—]+\s*(select|choose|none|pick)?\s*[-–—]*\s*$|^(none\s+selected|no\s+selection|n\/a|not\s+applicable)[\s.…]*$|^\(\s*(select|choose|none)/i;
    options = Array.from((el as HTMLSelectElement).options)
      .map((o) => o.text.trim())
      .filter((t) => !!t && !PLACEHOLDER_RE.test(t));
  }

  return {
    id: el.id,
    label,
    type,
    tagName: isCustomDrop ? "SELECT" : tag.toUpperCase(),
    placeholder,
    name,
    ariaLabel,
    options,
    isFileUpload,
    role: el.getAttribute("role") ?? undefined,
    ariaAutocomplete: el.getAttribute("aria-autocomplete") ?? undefined,
  };
}

function isCustomDropdownEl(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();

  // Native <input> and <textarea> are ALWAYS text fields — never click-to-open dropdowns.
  // <input role="combobox"> is a typeahead/autocomplete text field (e.g. Greenhouse
  // "Location (City)"), not a select-style dropdown. Treating it as a custom dropdown
  // causes the filler to click-wait for a listbox that never appears.
  if (tag === "input" || tag === "textarea") return false;

  const role = el.getAttribute("role") ?? "";
  if (role === "combobox" || role === "listbox") return true;
  const popup = el.getAttribute("aria-haspopup") ?? "";
  if (popup === "listbox" || popup === "true") return true;
  if (el.hasAttribute("aria-expanded") && (tag === "button" || role === "button")) return true;
  return false;
}

// ── Label resolution ──────────────────────────────────────────────────────────
// Walk up ancestor chain looking for previous-sibling text that acts as a label.
// We do NOT read container/ancestor body text — that causes distant text (e.g.
// section headings, other filled values) to bleed into field labels.

// A label is "junk" if it's clearly a placeholder, prompt-text, or a
// current-selection echo — NOT a real question. Workday wires accessibility
// labels onto its hidden <select> elements showing the CURRENT VALUE plus
// "Required" ("Select One Required", "Yes Required", "No Required") which
// short-circuit our resolver before it reaches the actual question label
// elsewhere in the DOM. Treat any of these as "keep searching".
const JUNK_LABEL_RE = /^(select(\s*(one|an option|an? \w+))?(\s*\.{3}|\s*…)?(\s*required)?(\s*\*+)?|select[\s.…]*|—\s*select\s*—|choose(\s*an?\s*option)?(\s*required)?|--+|---+|(please\s+)?(select|choose|pick)(\s+an?\s*option)?(\s*required)?|none\s*selected|placeholder|(yes|no|n\/?a|none|not applicable)\s+required|tap\s+to\s+select|click\s+to\s+select)$/i;

// For SELECT / BUTTON-as-dropdown fields specifically, a bare "Yes" or
// "No" can NEVER be the question label — it's always the current
// selection echoed back. For radio buttons and checkboxes, "Yes" / "No"
// CAN be legitimate per-option labels, so we keep those alive.
const DROPDOWN_VALUE_ECHO_RE = /^(yes|no|n\/?a|none|not applicable|other)$/i;

function isJunkLabel(text: string | null | undefined, el?: HTMLElement): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (JUNK_LABEL_RE.test(trimmed)) return true;
  if (el) {
    const tag = el.tagName;
    const isDropdownLike =
      tag === "SELECT" ||
      tag === "BUTTON" ||
      (el.getAttribute("aria-haspopup") === "listbox") ||
      (el.getAttribute("role") === "combobox");
    if (isDropdownLike && DROPDOWN_VALUE_ECHO_RE.test(trimmed)) return true;
  }
  return false;
}

function resolveLabel(el: HTMLElement): string {
  // 1. <label for="id">
  if (el.id) {
    try {
      const lbl = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) {
        const text = cleanLabelText(lbl.innerText);
        if (text && !isJunkLabel(text, el)) return text;
      }
    } catch { /* CSS.escape might fail on unusual IDs */ }
  }

  // 1b. <label for="ancestorId"> — Workday wraps its dropdown button in a
  // div that owns the form-field id; the <label for=...> points at THAT
  // wrapper, not at the button we picked up. Walk up to 7 ancestors and
  // try each one's id against `<label for=>`. This single fix unblocks
  // every Workday dropdown ("Are you legally authorized…", "Are you
  // willing to relocate…", "What is your notice period?", etc.).
  let anc: HTMLElement | null = el.parentElement;
  for (let depth = 0; depth < 7 && anc; depth++) {
    if (anc.id) {
      try {
        const lbl = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(anc.id)}"]`);
        if (lbl) {
          const text = cleanLabelText(lbl.innerText);
          if (text && !isJunkLabel(text, el)) return text;
        }
      } catch { /* CSS.escape may fail on unusual IDs */ }
    }
    anc = anc.parentElement;
  }

  // 2. aria-labelledby — but ignore placeholder-only references.
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const texts = labelledBy
      .split(" ")
      .map((id) => document.getElementById(id)?.innerText.trim())
      .filter(Boolean)
      .filter((t) => !isJunkLabel(t!, el));
    if (texts.length) return texts.join(" ");
  }

  // 3. aria-label
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel && !isJunkLabel(ariaLabel, el)) return ariaLabel.trim();

  // 4. data-label / data-field-label (Lever, Ashby, iCIMS)
  const dataLabel = el.getAttribute("data-label") ?? el.getAttribute("data-field-label");
  if (dataLabel && !isJunkLabel(dataLabel, el)) return dataLabel.trim();

  // 5. title attribute fallback
  const title = el.getAttribute("title");
  if (title && !isJunkLabel(title, el)) return title.trim();

  // 6. Wrapping <label>
  const parentLabel = el.closest("label");
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("input,select,textarea,button").forEach((c) => c.remove());
    const text = cleanLabelText(clone.innerText);
    if (text && !isJunkLabel(text, el)) return text;
  }

  // 7. Walk up ancestors (up to 7 levels), check previous siblings for label-like text.
  //    Handles: <div><p>Question?</p><input/></div> and similar structures used by
  //    Greenhouse, Lever, SmartRecruiters, BambooHR, Jobvite, and generic forms.
  let node: HTMLElement | null = el;
  for (let depth = 0; depth < 7; depth++) {
    const parent = node?.parentElement;
    if (!parent) break;

    const children = Array.from(parent.children) as HTMLElement[];
    const nodeIdx = children.indexOf(node as HTMLElement);

    for (let i = nodeIdx - 1; i >= 0; i--) {
      const sib = children[i];
      // Skip the sibling only if it contains a VISIBLE form input — Workday
      // and a few other ATSes embed `<input type="hidden">` inside their
      // `<label>` for accessibility tracking. The old check was too strict:
      // it skipped any sibling with any input, hiding the real label.
      if (hasVisibleFormInput(sib)) continue;
      const text = cleanLabelText((sib as HTMLElement).innerText ?? "");
      if (text && text.length >= 2 && text.length <= 400 && !isJunkLabel(text, el)) return text;
    }

    node = parent;
  }

  // 7b. Form-field wrapper anchor: walk up looking for the canonical
  //     wrapper that ATS platforms use, then grab the first non-junk
  //     label inside it. The wrapper is identified by ANY of:
  //       • data-automation-id starting with "formField", "formItem",
  //         "questionItem" (Workday's signature — also used by
  //         SuccessFactors and several Workday-hybrid ATSes).
  //       • class containing standard form-field markers (formField,
  //         form-field, questionItem, fieldGroup, css-formInput) —
  //         platform-agnostic. We DELIBERATELY do not include a
  //         specific Emotion hash like "css-gvoll6" here because those
  //         hashes change on every Workday deploy; if a Workday update
  //         renames css-gvoll6, the data-automation-id selector above
  //         still anchors us correctly.
  //     Capped at depth 12 to traverse deeply nested column/grid
  //     wrappers. Per-candidate isJunkLabel filter rejects placeholder
  //     / value-echo strings ("Yes Required", "Select One", etc.).
  {
    let n: HTMLElement | null = el.parentElement;
    for (let depth = 0; depth < 12 && n; depth++) {
      const auto = n.getAttribute("data-automation-id") ?? "";
      const cls  = typeof n.className === "string" ? n.className : "";
      const isFormFieldWrapper =
        /^formField|^formItem|^questionItem/.test(auto) ||
        /formField|form-field|formItem|form-item|questionItem|fieldGroup|css-formInput/.test(cls);
      if (isFormFieldWrapper) {
        // Order of preference inside the wrapper:
        //   1. <label> (most semantic)
        //   2. Any [class*="label"] element (Workday's actual pattern —
        //      no <label> element, just a styled div)
        //   3. Headings / <legend> (some Workday variants and other
        //      ATSes use these instead of labels)
        for (const sel of ["label", "[class*='label']", "h1,h2,h3,h4,h5,h6,legend"]) {
          const node2 = n.querySelector<HTMLElement>(sel);
          if (!node2 || node2.contains(el) || node2 === el) continue;
          const text = cleanLabelText(node2.innerText);
          if (text && text.length >= 2 && text.length <= 400 && !isJunkLabel(text, el)) {
            return text;
          }
        }
      }
      n = n.parentElement;
    }
  }

  // 7c. Generic last-ditch: walk up ancestors and at each level look for a
  //     <label> ELEMENT in the subtree (other than one that contains this
  //     field). Falls back when no Workday-style wrapper exists. Increased
  //     depth to 12 (was 5) so deeply-nested grid layouts still hit.
  let scope: HTMLElement | null = el.parentElement;
  for (let depth = 0; depth < 12 && scope; depth++) {
    const labels = Array.from(scope.querySelectorAll<HTMLLabelElement>("label"))
      .filter((lbl) => !lbl.contains(el));
    if (labels.length === 1) {
      const text = cleanLabelText(labels[0].innerText);
      if (text && text.length >= 2 && text.length <= 400) return text;
    }
    scope = scope.parentElement;
  }

  // 8. Fallback: placeholder or name attribute
  return (el as HTMLInputElement).placeholder || (el as HTMLInputElement).name || "";
}

// Treats hidden inputs (type="hidden", display:none, visibility:hidden) as
// "not a visible form input" — so a <label> with a hidden a11y/tracking
// input inside still qualifies as a label, not as another form field.
function hasVisibleFormInput(root: Element): boolean {
  const matches = root.querySelectorAll("input, select, textarea");
  for (const node of matches) {
    const inp = node as HTMLInputElement;
    const type = (inp.type ?? "").toLowerCase();
    if (type === "hidden") continue;
    const cs = window.getComputedStyle(inp);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    return true;
  }
  return false;
}

function cleanLabelText(text: string): string {
  return text.replace(/\s*[*†‡✱•(required)]+\s*$/gi, "").replace(/\s+/g, " ").trim();
}
