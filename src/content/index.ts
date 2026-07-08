import { togglePanel } from "./panel";
import { detectFields } from "./detector";
import { installAiIcons } from "./ai-icon";
import type { Message } from "../shared/types";

const WIN = window as Window & { __galaxyLoaded?: boolean };
if (!WIN.__galaxyLoaded) {
  WIN.__galaxyLoaded = true;

  const isTopFrame = window === window.top;

  console.log(`[Galaxy Auto-Filler] Content script ready on ${location.href} (${isTopFrame ? "top" : "iframe"})`);

  // Install the in-page ✨ AI icons on every textarea / question-style text
  // input. Top frame only — iframes typically host nested ATS forms whose
  // labels are unreliable for AI question generation.
  if (isTopFrame) installAiIcons();

  chrome.runtime.onMessage.addListener((message: Message, _sender, sendResponse) => {
    switch (message.type) {
      case "PING":
        sendResponse({ ok: true });
        break;

      case "TOGGLE_PANEL":
        // Panel only appears in the top-level frame, not inside iframes.
        if (isTopFrame) togglePanel();
        sendResponse({ ok: true });
        break;

      case "DETECT_FIELDS":
        // Any frame (top or iframe) can respond to field detection.
        // The top-level panel aggregates results from all frames.
        sendResponse({ fields: detectFields() });
        break;
    }
    return true;
  });
}
