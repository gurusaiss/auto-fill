// ── Admin questions (content-script side) ──────────────────────────────────
// This module is imported ONLY by the content script bundle. The actual
// network fetch (GitHub raw → bundled questions.json fallback) lives in
// the service worker (see service-worker.ts) so we sidestep the host page's
// Content-Security-Policy (Greenhouse and others block cross-origin fetches
// from page context).
//
// IMPORTANT: do not import this file from any service-worker-side module.
// Vite would then split it into a shared chunk and emit a top-level `import`
// into content/index.js — but content scripts run as classic scripts and
// cannot parse `import`.

const CACHE_KEY = "galaxy_admin_questions_cache";

export interface AdminQuestion {
  id: string;
  keyword: string;
  display_label: string | null;
  category: string;
  placeholder: string | null;
  priority: number;
  active: boolean;
}

interface CacheEntry {
  questions: AdminQuestion[];
  fetchedAt: number;
}

// Asks the service worker to fetch fresh questions. Falls back to cache only
// if the service worker call fails (offline / extension restart mid-flight).
export async function getAdminQuestions(): Promise<AdminQuestion[]> {
  // Short-circuit when the content script is orphaned (the extension was
  // reloaded while this page was open). Calls to chrome.runtime.* would
  // throw "Extension context invalidated"; we silently fall back to cache
  // instead of spamming the console every 10 seconds.
  if (!isExtensionContextAlive()) {
    const cached = await loadCache().catch(() => null);
    const e = new Error("Extension context invalidated") as Error & { code: string };
    e.code = "CONTEXT_INVALIDATED";
    // Surface the dead-context signal so the panel can stop polling, but
    // also stash the cached list on the error for callers that just want
    // to keep showing something.
    (e as Error & { cached: AdminQuestion[] }).cached = cached?.questions ?? [];
    throw e;
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: "FETCH_ADMIN_QUESTIONS" }) as
      { questions?: AdminQuestion[]; error?: string } | null;
    if (!res || res.error) throw new Error(res?.error || "no response");
    const fetched = res.questions ?? [];
    await saveCache({ questions: fetched, fetchedAt: Date.now() });
    return fetched;
  } catch (err) {
    const msg = String(err);
    // The runtime check above can race with an in-flight reload — handle the
    // exception path identically (silent, surface the sentinel).
    if (/context invalidated|Extension context invalidated|Receiving end does not exist/i.test(msg)) {
      const cached = await loadCache().catch(() => null);
      const e = new Error("Extension context invalidated") as Error & { code: string };
      e.code = "CONTEXT_INVALIDATED";
      (e as Error & { cached: AdminQuestion[] }).cached = cached?.questions ?? [];
      throw e;
    }
    console.warn("[FillR] Admin questions fetch failed, using cached:", err);
    const cached = await loadCache();
    return cached?.questions ?? [];
  }
}

// True iff the extension's runtime is still attached to this page. After the
// user reloads the extension at chrome://extensions, existing tabs keep their
// content scripts but `chrome.runtime.id` becomes undefined.
function isExtensionContextAlive(): boolean {
  try { return !!(chrome && chrome.runtime && chrome.runtime.id); }
  catch { return false; }
}

// ── User answers ────────────────────────────────────────────────────────────
// Stored locally per device. Keyed by the admin question's `keyword` so that
// rotating IDs (e.g. recreating a question) doesn't lose the user's answer.
const ANSWERS_KEY = "galaxy_admin_answers";

export async function loadAdminAnswers(): Promise<Record<string, string>> {
  try {
    const result = await chrome.storage.local.get(ANSWERS_KEY);
    return (result[ANSWERS_KEY] as Record<string, string>) ?? {};
  } catch { return {}; }
}

export async function saveAdminAnswers(answers: Record<string, string>): Promise<void> {
  await chrome.storage.local.set({ [ANSWERS_KEY]: answers });
}

// ── Cache (used by content script as a fallback after a failed fetch) ──────
async function loadCache(): Promise<CacheEntry | null> {
  try {
    const result = await chrome.storage.local.get(CACHE_KEY);
    return (result[CACHE_KEY] as CacheEntry) ?? null;
  } catch { return null; }
}

async function saveCache(entry: CacheEntry): Promise<void> {
  try { await chrome.storage.local.set({ [CACHE_KEY]: entry }); }
  catch { /* quota-exceeded is non-fatal */ }
}
