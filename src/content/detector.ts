import { getFormFields } from "./shadow-dom";
import { extractFieldInfo } from "./heuristics";
import { collectIframeFields } from "./iframe-bridge";
import type { SerializedField } from "../shared/types";

export function detectFields(): SerializedField[] {
  const seen = new Set<string>();
  const results: SerializedField[] = [];

  // Scope to a modal/dialog ONLY if the dialog actually contains visible form fields.
  const scopedRoot = resolveDetectionRoot();

  // 1. Main document (including shadow DOM)
  const elements = getFormFields(scopedRoot);
  for (const el of elements) {
    if (isJunkField(el)) continue;

    const isHiddenSelect = el.tagName === "SELECT" && !isVisible(el);
    if (isHiddenSelect) {
      const sel = el as HTMLSelectElement;
      if (!sel.disabled && hasRealOptions(sel)) {
        const info = extractFieldInfo(el);
        if (info && !seen.has(info.id)) { seen.add(info.id); results.push(info); }
      }
      continue;
    }

    if (!isVisible(el)) continue;
    const info = extractFieldInfo(el);
    if (!info) continue;
    if (seen.has(info.id)) continue;
    seen.add(info.id);
    results.push(info);
  }

  // 2. Same-origin iframes
  for (const field of collectIframeFields()) {
    if (!seen.has(field.id)) {
      seen.add(field.id);
      results.push(field);
    }
  }

  // 3. Radio button groups
  results.push(...collectRadioGroups(seen, scopedRoot));

  // 4. Fallback: if nothing found yet, scan the full document with relaxed visibility
  if (!results.length) {
    const fallback = getFormFields(document.documentElement);
    for (const el of fallback) {
      if (!isBasicallyVisible(el)) continue;
      const info = extractFieldInfo(el);
      if (!info) continue;
      if (seen.has(info.id)) continue;
      seen.add(info.id);
      results.push(info);
    }
  }

  console.log(`[Galaxy Auto-Filler] Detected ${results.length} field(s)`);
  return results;
}

// Heuristic junk filter — these are inputs the page renders for non-form
// purposes (page search, file-attach button hooks, captcha hidden tokens,
// Greenhouse honeypot fields, Workday top-bar UI). They should never appear
// in the skipped list.
function isJunkField(el: HTMLElement): boolean {
  const inp = el as HTMLInputElement;
  const tag = el.tagName;
  const type = (inp.type ?? "").toLowerCase();
  const name = (inp.name ?? "").toLowerCase();
  const id   = (el.id ?? "").toLowerCase();
  const aria = (el.getAttribute("aria-label") ?? "").toLowerCase();
  const auto = (el.getAttribute("data-automation-id") ?? "").toLowerCase();

  // type="search" — page search bars
  if (tag === "INPUT" && type === "search") return true;

  // reCAPTCHA hidden response token
  if (id === "g-recaptcha-response" || name === "g-recaptcha-response") return true;

  // Greenhouse honeypot / autofill-trap fields (always invisible to users)
  if (/honeypot|autofill[\s_-]?trap/.test(`${id} ${name}`)) return true;

  // Type=image / submit / reset / button — already filtered by the selector but
  // just in case any leak through
  if (tag === "INPUT" && /^(image|submit|reset|button)$/.test(type)) return true;

  // "Attach" / "Search" pseudo-fields: <input> elements whose label is exactly
  // these words and that don't accept user data (no name, no real type).
  if (/^(attach|search)$/i.test(aria) && !inp.name) return true;

  // ── Workday top-bar / nav chrome ──────────────────────────────────────────
  // The language selector ("English"), settings menu, account menu, "Change email"
  // etc. are buttons with aria-haspopup that our custom-dropdown detection
  // mistakes for form fields. They live in <header> / <nav> / role="banner"
  // ancestors which means they're page chrome, not part of the application form.
  if (el.closest("header, nav, [role='banner'], [role='navigation']")) return true;

  // Workday-specific automation IDs that are part of the page chrome
  if (/languageSelector|globalSettings|userMenu|accountSettings|changeEmail|signOut/i.test(auto)) return true;
  if (/languageSelector|globalSettings|userMenu|accountSettings|changeEmail|signOut/i.test(id)) return true;
  if (/^(settings|language|account|menu)$/i.test(aria.trim())) return true;

  return false;
}

function hasRealOptions(sel: HTMLSelectElement): boolean {
  return Array.from(sel.options).some(
    (o) => o.value && !/^(select|--|choose|none)/i.test(o.text.trim())
  );
}

// ── Root resolution ───────────────────────────────────────────────────────────

function resolveDetectionRoot(): HTMLElement {
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"]:not([aria-hidden="true"]), dialog[open]')
  );

  for (const dialog of dialogs) {
    // Only use a dialog as root if it contains ≥1 visible form field
    const fields = dialog.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([type="submit"]), select, textarea'
    );
    const hasVisible = Array.from(fields).some(isVisible);
    if (hasVisible) return dialog;
  }

  return document.documentElement;
}

// ── Visibility ────────────────────────────────────────────────────────────────
// Walk ancestors checking computed style. We intentionally do NOT restrict to the
// current viewport — forms below the fold are valid targets; the filler scrolls to them.

function isVisible(el: HTMLElement): boolean {
  let node: HTMLElement | null = el;
  while (node && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (parseFloat(style.opacity) < 0.05) return false;
    node = node.parentElement;
  }
  const rect = el.getBoundingClientRect();
  // Require at least 2×2 rendered px (filters 1px a11y-hidden inputs)
  if (rect.width < 2 || rect.height < 2) return false;
  return true;
}

// Fallback — only skips explicit display:none on the element itself.
function isBasicallyVisible(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

// ── Radio groups ──────────────────────────────────────────────────────────────

function collectRadioGroups(seen: Set<string>, root: HTMLElement): SerializedField[] {
  const groups = new Map<string, HTMLInputElement[]>();
  const allRadios = Array.from(
    root.querySelectorAll<HTMLInputElement>('input[type="radio"]')
  ).filter(isVisible);

  for (const r of allRadios) {
    const key = r.name || r.id;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  const result: SerializedField[] = [];
  for (const [name, radios] of groups) {
    const syntheticId = `galaxy-radio-${name}`;
    if (seen.has(syntheticId)) continue;

    const label = resolveRadioGroupLabel(radios[0]);
    if (!label) continue;

    const options = radios.map(r => {
      try {
        const lbl = r.id
          ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(r.id)}"]`)
          : null;
        return lbl?.innerText.trim() || r.labels?.[0]?.innerText.trim() || r.value;
      } catch { return r.value; }
    }).filter(Boolean);

    seen.add(syntheticId);
    result.push({
      id: syntheticId,
      label,
      type: "radio",
      tagName: "INPUT",
      placeholder: "",
      name,
      ariaLabel: radios[0].getAttribute("aria-label") ?? "",
      options,
      groupName: name,
    });
  }
  return result;
}

function resolveRadioGroupLabel(firstRadio: HTMLInputElement): string {
  const fieldset = firstRadio.closest("fieldset");
  if (fieldset) {
    const legend = fieldset.querySelector("legend");
    if (legend) return legend.innerText.trim();
  }
  let node: HTMLElement | null = firstRadio.parentElement;
  for (let i = 0; i < 6; i++) {
    if (!node) break;
    const labelledBy = node.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(" ")
        .map(id => document.getElementById(id)?.innerText.trim())
        .filter(Boolean).join(" ");
      if (text) return text;
    }
    const children = Array.from(node.parentElement?.children ?? []) as HTMLElement[];
    const idx = children.indexOf(node);
    for (let j = idx - 1; j >= 0; j--) {
      const sib = children[j];
      if (sib.querySelector("input")) continue;
      const t = sib.innerText?.trim();
      if (t && t.length >= 3 && t.length <= 300) return t;
    }
    node = node.parentElement;
  }
  return "";
}
