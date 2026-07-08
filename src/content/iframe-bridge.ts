import { getFormFields } from "./shadow-dom";
import { extractFieldInfo } from "./heuristics";
import type { SerializedField } from "../shared/types";

/**
 * Collect form fields from same-origin iframes (synchronous).
 * Cross-origin iframes are handled separately via the DETECT_FIELDS message
 * that the background script injects using chrome.scripting (all_frames: true).
 */
export function collectIframeFields(): SerializedField[] {
  const results: SerializedField[] = [];
  const iframes = Array.from(document.querySelectorAll("iframe"));

  for (const iframe of iframes) {
    let doc: Document | null = null;
    try {
      doc = iframe.contentDocument;
    } catch {
      // cross-origin iframe — content script handles detection there directly
      continue;
    }
    if (!doc) continue;

    const fields = getFormFields(doc.documentElement);
    for (const el of fields) {
      const info = extractFieldInfo(el);
      if (info) results.push(info);
    }
  }
  return results;
}
