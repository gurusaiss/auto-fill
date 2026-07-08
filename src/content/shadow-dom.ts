// Universal form-field selector covering all major ATS platforms.
// NOTE: [aria-haspopup] does NOT require [aria-expanded] — many platforms (Greenhouse,
// Lever, Ashby) omit aria-expanded on the closed state, breaking the stricter selector.
const FIELD_SELECTOR = [
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',
  "select",
  "textarea",
  '[contenteditable="true"]',
  '[role="combobox"]',
  // Any element that advertises a popup — covers Greenhouse, Workday, LinkedIn, etc.
  '[aria-haspopup="listbox"]',
  '[aria-haspopup="true"]',
  // Button/div used as a dropdown trigger (aria-expanded present)
  'button[aria-expanded]',
  '[role="button"][aria-expanded]',
].join(", ");

/**
 * Collect all form fields from a root, recursing into shadow roots.
 * Uses querySelectorAll (fast, native) instead of manual DOM walk.
 */
export function getFormFields(root: Document | ShadowRoot | Element): HTMLElement[] {
  const seen = new Set<Element>();
  const results: HTMLElement[] = [];

  function collect(node: Document | ShadowRoot | Element) {
    for (const el of node.querySelectorAll<HTMLElement>(FIELD_SELECTOR)) {
      if (!seen.has(el)) {
        seen.add(el);
        results.push(el);
      }
    }
    // Recurse into any shadow roots in this subtree
    for (const el of node.querySelectorAll("*")) {
      if ((el as HTMLElement).shadowRoot) {
        collect((el as HTMLElement).shadowRoot!);
      }
    }
  }

  collect(root);
  return results;
}

export function isFormField(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return !["hidden", "submit", "button", "reset", "image"].includes(type);
  }
  if (el.getAttribute("contenteditable") === "true") return true;
  const role = el.getAttribute("role") ?? "";
  if (role === "combobox") return true;
  const popup = el.getAttribute("aria-haspopup") ?? "";
  if ((popup === "listbox" || popup === "true") && el.hasAttribute("aria-expanded")) return true;
  return false;
}
