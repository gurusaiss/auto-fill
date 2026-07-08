// ── AI Icon (in-page autocomplete for application questions) ────────────────
// Floats a tiny ✨ button on every textarea (and question-style text input)
// already on the page. Clicking it:
//   1. Reads the field's nearest label as the question
//   2. Loads the saved profile from chrome.storage.local
//   3. Captures the job-description visible on the page
//   4. Sends CHAT_ASK_SINGLE to the service worker (Gemini)
//   5. Writes the returned answer into the field using React-friendly
//      setter + input/change events
//
// Auto-Fill, Chat, and Profile flows are untouched. Existing keyboard /
// click behavior of the underlying input is preserved — the button sits in
// the top-right corner of the field with its own pointer events.

import type { UserProfile, ChatAskSingleResponse } from "../shared/types";

// Marker so the same field never gets two icons.
const MARKER = "data-galaxy-ai-icon";
// Min textarea / input height to consider — skip tiny inline boxes.
const MIN_HEIGHT_PX = 32;
// Question-like keywords for text inputs (textareas always qualify).
const QUESTION_RE = /\?$|^\s*(why|how|what|tell|describe|explain|share|give|list)\b/i;

// Per-field registry so we can reposition + cleanup orphans.
interface IconRecord { target: HTMLElement; button: HTMLButtonElement; }
const icons = new Map<HTMLElement, IconRecord>();

// ── Profile cache (storage is async; cache so click handler is snappy) ─────
let cachedProfile: UserProfile | null = null;
async function getProfile(): Promise<UserProfile | null> {
  if (cachedProfile) return cachedProfile;
  try {
    const res = await chrome.storage.local.get("galaxy_profile");
    cachedProfile = (res.galaxy_profile as UserProfile) ?? null;
    return cachedProfile;
  } catch { return null; }
}
// Invalidate cache when storage changes (e.g. user saves an updated profile).
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.galaxy_profile) cachedProfile = null;
  });
} catch { /* not in a chrome context yet */ }

// ── JD extraction (same heuristic as panel.ts Chat tab) ────────────────────
// Duplicated here so this module is independent of panel.ts. Both files are
// content-script-only so no Vite chunk-splitting risk.
function grabJobDescription(): string {
  try {
    const SELECTORS: string[] = [
      // Greenhouse
      ".job__description.body", ".job__description",
      "#content .section-content", "#content .content-wrapper",
      ".job-post-content", ".section.page-centered .body",
      // Lever
      '[data-qa="job-description"]', ".posting-page .section-wrapper .content",
      ".posting-content", ".posting-page",
      // Workday
      '[data-automation-id="jobPostingDescription"]',
      '[data-automation-id="jobPostingDescriptionText"]',
      // LinkedIn
      ".description__text", ".show-more-less-html__markup",
      ".jobs-description__content", ".jobs-box__html-content",
      // Indeed
      "#jobDescriptionText", ".jobsearch-JobComponent-description",
      ".jobsearch-jobDescriptionText",
      // Glassdoor
      ".jobDescriptionContent", '[data-test="jobDescriptionText"]',
      // BambooHR / SmartRecruiters / Ashby / Wellfound
      ".BambooHR-ATS-Description", ".job-section.description",
      ".job-description", '[class*="JobDescription"]', '[class*="job-description"]',
      // iCIMS
      "#icims_content_iframe", ".iCIMS_JobContent", ".iCIMS_InfoMsg_Job",
      // Workable
      '[data-ui="job-description"]',
      // Recruitee / Teamtailor
      ".careers-page__content", ".job-content",
    ];
    for (const sel of SELECTORS) {
      try {
        const node = document.querySelector(sel) as HTMLElement | null;
        if (!node) continue;
        const text = (node.innerText || "").trim();
        if (text.length >= 300) return text.slice(0, 20000);
      } catch { /* invalid selector — skip */ }
    }
    for (const sel of ["main article", "main", "article", '[role="main"]']) {
      const node = document.querySelector(sel) as HTMLElement | null;
      if (!node) continue;
      const text = (node.innerText || "").trim();
      if (text.length >= 300 && text.length < (document.body?.innerText?.length ?? 0) * 0.95) {
        return text.slice(0, 20000);
      }
    }
    return (document.body?.innerText || "").trim().slice(0, 20000);
  } catch { return ""; }
}

// ── Label extractor (a slim version of detector.ts logic) ──────────────────
function getLabelFor(el: HTMLElement): string {
  const inp = el as HTMLInputElement;
  // 1. <label for="id">
  if (el.id) {
    try {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) return ((lbl as HTMLElement).innerText || "").trim();
    } catch { /* ignore */ }
  }
  // 2. aria-labelledby
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const parts: string[] = [];
    for (const id of labelledBy.split(/\s+/)) {
      try {
        const ref = document.getElementById(id);
        if (ref) parts.push((ref.innerText || "").trim());
      } catch { /* ignore */ }
    }
    if (parts.length) return parts.join(" ").trim();
  }
  // 3. aria-label
  const aria = el.getAttribute("aria-label");
  if (aria) return aria.trim();
  // 4. Wrapping <label>
  const parentLabel = el.closest("label");
  if (parentLabel) {
    const c = parentLabel.cloneNode(true) as HTMLElement;
    c.querySelectorAll("input,select,textarea,button").forEach((x) => x.remove());
    const text = (c.innerText || "").trim();
    if (text) return text;
  }
  // 5. Walk up to 8 ancestors looking for a label-like sibling
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
    // Look for a previous-sibling label or heading
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (/^(label|h[1-6]|legend|p|span|div)$/i.test(sib.tagName)) {
        const text = ((sib as HTMLElement).innerText || "").trim();
        if (text && text.length <= 400) return text;
      }
    }
    // Or a child label
    const lbl = node.querySelector("label");
    if (lbl && !lbl.contains(el)) {
      const text = (lbl.innerText || "").trim();
      if (text) return text;
    }
  }
  // 6. Placeholder / name fallback
  return (inp.placeholder || inp.name || "").trim();
}

// ── Visibility + element-type qualifier ─────────────────────────────────────
function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 40 || rect.height < MIN_HEIGHT_PX) return false;
  const cs = window.getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
  return true;
}

function isWritable(el: HTMLInputElement | HTMLTextAreaElement): boolean {
  return !el.disabled && !el.readOnly;
}

function isQualifyingTextInput(el: HTMLInputElement, label: string): boolean {
  // Only plain text inputs (not email/url/tel/etc — those are handled by Auto-Fill)
  const t = (el.type || "text").toLowerCase();
  if (t !== "text" && t !== "search") return false;
  if (!isWritable(el)) return false;
  // Must look like a question
  const haystack = `${label} ${el.placeholder || ""}`.trim();
  if (!haystack) return false;
  if (haystack.length >= 60) return true;            // long prompt → essay-style
  if (QUESTION_RE.test(haystack)) return true;       // contains ?, why, how, etc.
  return false;
}

// ── React-friendly value writer ────────────────────────────────────────────
// Uses the prototype setter so React's controlled-component change detection
// notices the new value, then dispatches input + change events.
function writeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el.tagName === "TEXTAREA"
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    try { setter.call(el, value); }
    catch { el.value = value; }
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

// ── Icon DOM construction ──────────────────────────────────────────────────
const ICON_STYLE_DEFAULT = {
  position: "fixed", zIndex: "2147483646",
  width: "26px", height: "26px",
  display: "flex", alignItems: "center", justifyContent: "center",
  background: "#ffffff", color: "#2563eb",
  border: "1px solid #bfdbfe", borderRadius: "6px",
  boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
  fontFamily: "system-ui,-apple-system,sans-serif",
  fontSize: "14px", lineHeight: "1",
  cursor: "pointer", userSelect: "none",
  padding: "0",
} as const;

function applyStyle(el: HTMLElement, st: Record<string, string>) {
  for (const k in st) (el.style as unknown as Record<string, string>)[k] = st[k];
}

function makeButton(target: HTMLInputElement | HTMLTextAreaElement): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "✨";
  btn.title = "Generate answer with AI";
  btn.setAttribute("aria-label", "Generate answer with AI");
  // Prevent the host page from claiming the button via its own listeners
  btn.setAttribute("data-galaxy-ai-icon-btn", "1");
  applyStyle(btn, ICON_STYLE_DEFAULT as unknown as Record<string, string>);

  // Don't let the page's textarea-focus-on-click logic swallow the click.
  btn.addEventListener("mousedown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void onIconClick(target, btn);
  });
  // Subtle hover feedback — suppressed while the button is in a
  // transient state (loading / success / error) so the colours set by
  // those state transitions stay visible.
  btn.addEventListener("mouseenter", () => {
    if (btn.dataset.galaxyState) return;
    btn.style.background = "#eff6ff";
    btn.style.borderColor = "#93c5fd";
  });
  btn.addEventListener("mouseleave", () => {
    if (btn.dataset.galaxyState) return;
    btn.style.background = "#ffffff";
    btn.style.borderColor = "#bfdbfe";
  });
  return btn;
}

// ── Click handler ──────────────────────────────────────────────────────────
async function onIconClick(target: HTMLInputElement | HTMLTextAreaElement, btn: HTMLButtonElement) {
  if (btn.dataset.galaxyState === "loading") return;

  const question = getLabelFor(target);
  if (!question) {
    showError(btn, "Couldn't read the question label.");
    return;
  }

  const profile = await getProfile();
  if (!profile || (!profile.firstName && !profile.lastName && !(profile.skills?.length ?? 0))) {
    showError(btn, "Open the extension and upload your resume first.");
    return;
  }

  const jobDescription = grabJobDescription();
  // Textareas → detailed; text inputs → short (paste-ready single line).
  const style: "short" | "detailed" = target.tagName === "TEXTAREA" ? "detailed" : "short";

  // Loading state
  btn.dataset.galaxyState = "loading";
  const originalText = btn.textContent || "✨";
  btn.textContent = "…";
  btn.style.background = "#eff6ff";
  btn.style.color = "#2563eb";
  btn.disabled = true;

  try {
    const resp = await chrome.runtime.sendMessage({
      type: "CHAT_ASK_SINGLE",
      payload: { question, profile, jobDescription, style, force: false },
    }) as ChatAskSingleResponse | null;

    if (!resp || resp.error || !resp.answer) {
      throw new Error(resp?.error || "No answer returned.");
    }
    writeValue(target, resp.answer.answer);

    // Brief success blink
    btn.textContent = "✓";
    btn.style.background = "#f0fdf4";
    btn.style.color = "#15803d";
    btn.style.borderColor = "#bbf7d0";
    setTimeout(() => {
      btn.textContent = originalText;
      btn.style.background = "#ffffff";
      btn.style.color = "#2563eb";
      btn.style.borderColor = "#bfdbfe";
    }, 1100);
  } catch (err) {
    showError(btn, String(err).replace(/^Error:\s*/, ""));
    btn.textContent = originalText;
  } finally {
    btn.disabled = false;
    btn.dataset.galaxyState = "";
  }
}

function showError(btn: HTMLButtonElement, message: string) {
  btn.title = message;
  btn.style.borderColor = "#fecaca";
  btn.style.background = "#fff1f2";
  btn.style.color = "#be123c";
  const t = btn.textContent;
  btn.textContent = "!";
  setTimeout(() => {
    btn.style.borderColor = "#bfdbfe";
    btn.style.background = "#ffffff";
    btn.style.color = "#2563eb";
    btn.textContent = t;
    btn.title = "Generate answer with AI";
  }, 2200);
}

// ── Positioning ────────────────────────────────────────────────────────────
// Place each button at the top-right corner of its target, INSIDE the
// textarea bounds with 6px of inset. Updated every animation frame the
// target is on-screen, hidden otherwise.
let rafPending = false;
function scheduleReposition() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    repositionAll();
  });
}

function repositionAll() {
  for (const rec of icons.values()) {
    repositionOne(rec);
  }
}

function repositionOne(rec: IconRecord) {
  const { target, button } = rec;
  if (!target.isConnected) {
    button.remove();
    icons.delete(target);
    return;
  }
  if (!isVisible(target)) {
    button.style.display = "none";
    return;
  }
  // Hide the icon when the field already holds content — the user doesn't
  // want a "Generate" button competing with the value they already entered
  // (or that Auto-Fill / AI just wrote). It re-appears if the field is
  // cleared, because the input/focus listeners in tryAttach trigger a
  // repaint here.
  const value = (target as HTMLInputElement | HTMLTextAreaElement).value || "";
  if (value.trim().length > 0) {
    button.style.display = "none";
    return;
  }
  const r = target.getBoundingClientRect();
  // Hide if the field is off-screen (cheap viewport intersection check).
  if (r.right < 0 || r.left > window.innerWidth || r.bottom < 0 || r.top > window.innerHeight) {
    button.style.display = "none";
    return;
  }
  button.style.display = "flex";
  button.style.top  = `${Math.max(4, r.top + 4)}px`;
  button.style.left = `${Math.max(4, r.right - 30)}px`;
}

// ── Scan + attach ──────────────────────────────────────────────────────────
function tryAttach(el: HTMLElement) {
  if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) return;
  if (el.getAttribute(MARKER)) return;
  // Skip Galaxy's own UI controls
  if (el.closest("#galaxy-auto-filler-host")) return;
  if (!isVisible(el)) return;
  if (!isWritable(el as HTMLInputElement | HTMLTextAreaElement)) return;

  // Eligibility:
  //   - Always for textareas
  //   - For text inputs, only when the label/placeholder reads question-like
  let eligible = false;
  if (el instanceof HTMLTextAreaElement) {
    eligible = true;
  } else if (el instanceof HTMLInputElement) {
    const label = getLabelFor(el);
    eligible = isQualifyingTextInput(el, label);
  }
  if (!eligible) return;

  el.setAttribute(MARKER, "1");
  const btn = makeButton(el as HTMLInputElement | HTMLTextAreaElement);
  document.body.appendChild(btn);
  const rec: IconRecord = { target: el, button: btn };
  icons.set(el, rec);
  repositionOne(rec);

  // React to value changes — user types, pastes, clears, or another
  // script writes a value. We re-evaluate visibility so the button hides
  // the moment the field becomes non-empty (Auto-Fill, AI writeback,
  // browser autofill, etc.) and reappears when the user clears it.
  const onValueChange = () => scheduleReposition();
  el.addEventListener("input", onValueChange);
  el.addEventListener("change", onValueChange);
  el.addEventListener("focus", onValueChange);
  el.addEventListener("blur", onValueChange);
}

function scan() {
  // Hard upper bound on candidates scanned per pass — defends against huge
  // generated DOMs. The cap is on candidates inspected, not icons attached,
  // because tryAttach is cheap when the field doesn't qualify.
  const candidates = document.querySelectorAll<HTMLElement>("textarea, input[type='text'], input[type='search'], input:not([type])");
  const limit = Math.min(candidates.length, 500);
  for (let i = 0; i < limit; i++) {
    tryAttach(candidates[i]);
  }
}

// ── Public installer ───────────────────────────────────────────────────────
let installed = false;
export function installAiIcons() {
  if (installed) return;
  installed = true;

  scan();
  scheduleReposition();

  // Re-scan on DOM mutations. Debounced via rAF so a burst of mutations
  // (typical on React-heavy pages) collapses to one scan per frame.
  let scanPending = false;
  const mo = new MutationObserver(() => {
    if (scanPending) return;
    scanPending = true;
    requestAnimationFrame(() => {
      scanPending = false;
      scan();
      repositionAll();
    });
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  // Keep buttons glued to their fields during scroll, resize, and focus
  // changes that might shift layout.
  window.addEventListener("scroll", scheduleReposition, { passive: true, capture: true });
  window.addEventListener("resize", scheduleReposition, { passive: true });
}
