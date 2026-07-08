import {
  loadProfile, saveProfile,
  loadResumeFile, saveResumeFile,
  loadCandidateInfo, saveCandidateInfo,
  loadCandidateInfoFile, saveCandidateInfoFile,
  loadGeminiKey, saveGeminiKey, clearAllData,
  loadApplicationLog, addApplication, clearApplicationLog,
} from "../shared/storage";
import type { StoredResumeFile } from "../shared/storage";
import type {
  Message, ClassifyRequest, ClassifyResponse,
  SerializedField, UserProfile, CandidateInfo, ApplicationEntry,
  ParseResumeRequest, ParseResumeResponse,
  ParseCandidateInfoRequest, ParseCandidateInfoResponse,
  ChatAskRequest, ChatAskBothResponse,
  ChatAskSingleRequest, ChatAskSingleResponse,
} from "../shared/types";
import { parseResumeWithGemini, parseCandidateInfoWithGemini } from "../shared/llm/gemini";
import { chatAskBoth, chatAskSingle, clearChatCache } from "../shared/llm/chat";
import { buildResumeSummary, buildCandidateInfoSummary } from "../shared/summaries";

// ── Admin-questions (bundled only — privacy-first) ────────────────────────────
// FillR is designed to make ZERO network requests except to Google Gemini
// (only when the user triggers an AI action with their own API key). All
// questions are bundled with the extension — no external fetch, no GitHub,
// no rate limits, no CDN lag. Users can add their own Q&A pairs directly
// in the Custom Answers section of the Profile tab.

interface AdminQuestion {
  id: string;
  keyword: string;
  display_label: string | null;
  category: string;
  placeholder: string | null;
  priority: number;
  active: boolean;
}

async function loadBundledAdminQuestions(): Promise<AdminQuestion[]> {
  const bundledUrl = chrome.runtime.getURL("questions.json");
  const res = await fetch(bundledUrl);
  if (!res.ok) throw new Error(`Bundled questions.json missing (${res.status})`);
  const questions = await res.json() as unknown;
  if (!Array.isArray(questions)) throw new Error("questions.json is not a JSON array");
  return (questions as AdminQuestion[])
    .filter((q) => q && q.active !== false)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
}

// ── Icon click ────────────────────────────────────────────────────────────────

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !isInjectableUrl(tab.url)) return;
  const tabId = tab.id;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "TOGGLE_PANEL" });
    chrome.action.setBadgeText({ text: "", tabId });
  } catch {
    // sendMessage failed — content script is either missing (never injected
    // on this page) or orphaned (extension was reloaded since the page
    // loaded). Re-inject the latest bundle programmatically so the user
    // doesn't need to reload every job page after each extension update.
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: ["content/index.js"],
      });
      // Wait a beat for the freshly injected script to mount its message
      // listener before we retry the toggle.
      await new Promise((r) => setTimeout(r, 120));
      await chrome.tabs.sendMessage(tabId, { type: "TOGGLE_PANEL" });
      chrome.action.setBadgeText({ text: "", tabId });
    } catch {
      // Last-resort: reload the tab. Rare — only fires when executeScript
      // itself fails (chrome:// pages, web store, etc.) which we already
      // gate via isInjectableUrl. Show a badge so the user sees something.
      chrome.action.setBadgeText({ text: "↻", tabId });
      chrome.action.setBadgeBackgroundColor({ color: "#7c3aed", tabId });
    }
  }
});

function isInjectableUrl(url?: string): boolean {
  return !!url && (url.startsWith("http://") || url.startsWith("https://"));
}

// ── Message router ────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => { console.error("[FillR]", err); sendResponse({ error: String(err) }); });
  return true;
});

async function handleMessage(message: Message, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case "PING":        return { ok: true };
    case "GET_PROFILE": return loadProfile();
    case "SAVE_PROFILE":
      await saveProfile(message.payload as UserProfile);
      // Profile changed → drop the chat answer cache so the next Q&A
      // ground in the latest resume, not stale answers built from the
      // previous profile. Fire-and-forget — failure here is non-fatal.
      clearChatCache().catch(() => null);
      return { ok: true };
    case "GET_RESUME_FILE": return loadResumeFile();
    case "SAVE_RESUME_FILE":
      // null payload = clear the saved resume (used by "Clear & re-upload" button)
      if (message.payload === null) {
        await chrome.storage.local.remove("galaxy_resume_file");
      } else {
        await saveResumeFile(message.payload as StoredResumeFile);
      }
      return { ok: true };
    case "CLASSIFY_FIELDS": {
      const { fields, profile, candidateInfo, adminAnswers } = message.payload as ClassifyRequest;
      return { mappings: classifyFields(fields, profile, candidateInfo ?? null, adminAnswers ?? []) } satisfies ClassifyResponse;
    }
    case "GET_CANDIDATE_INFO":
      return loadCandidateInfo();
    case "SAVE_CANDIDATE_INFO":
      if (message.payload === null) {
        await chrome.storage.local.remove("galaxy_candidate_info");
      } else {
        await saveCandidateInfo(message.payload as CandidateInfo);
      }
      return { ok: true };
    case "GET_CANDIDATE_INFO_FILE":
      return loadCandidateInfoFile();
    case "SAVE_CANDIDATE_INFO_FILE":
      if (message.payload === null) {
        await chrome.storage.local.remove("galaxy_candidate_info_file");
      } else {
        await saveCandidateInfoFile(message.payload as StoredResumeFile);
      }
      return { ok: true };
    case "GET_GEMINI_KEY":
      return { key: await loadGeminiKey() };
    case "SAVE_GEMINI_KEY":
      await saveGeminiKey((message.payload as { key: string }).key ?? "");
      return { ok: true };
    case "CLEAR_ALL_DATA":
      await clearAllData();
      return { ok: true };
    case "GET_APPLICATION_LOG":
      return loadApplicationLog();
    case "LOG_APPLICATION":
      await addApplication(message.payload as ApplicationEntry);
      return { ok: true };
    case "CLEAR_APPLICATION_LOG":
      await clearApplicationLog();
      return { ok: true };
    case "PARSE_RESUME": {
      const req = message.payload as ParseResumeRequest;
      try {
        const geminiKey = await loadGeminiKey();
        const profile = await parseResumeWithGemini(req.fileData, req.mimeType, geminiKey, req.precomputedText);
        return { profile, summary: buildResumeSummary(profile) } satisfies ParseResumeResponse;
      } catch (err) {
        return { profile: {}, summary: "", error: String(err) } satisfies ParseResumeResponse;
      }
    }
    case "PARSE_CANDIDATE_INFO": {
      const req = message.payload as ParseCandidateInfoRequest;
      try {
        const geminiKey = await loadGeminiKey();
        const info = await parseCandidateInfoWithGemini(req.fileData, req.mimeType, geminiKey, req.precomputedText);
        return { info, summary: buildCandidateInfoSummary(info) } satisfies ParseCandidateInfoResponse;
      } catch (err) {
        return { info: {}, summary: "", error: String(err) } satisfies ParseCandidateInfoResponse;
      }
    }
    case "FETCH_ADMIN_QUESTIONS": {
      // Loaded from bundled questions.json — no external network request.
      try {
        const questions = await loadBundledAdminQuestions();
        return { questions };
      } catch (err) {
        return { questions: [], error: String(err) };
      }
    }
    case "CHAT_ASK_BOTH": {
      const req = message.payload as ChatAskRequest;
      try {
        const geminiKey = await loadGeminiKey();
        const { short, detailed } = await chatAskBoth(req.question, req.profile, req.jobDescription || "", geminiKey);
        return { short, detailed } satisfies ChatAskBothResponse;
      } catch (err) {
        return { error: String(err) } satisfies ChatAskBothResponse;
      }
    }
    case "CHAT_ASK_SINGLE": {
      const req = message.payload as ChatAskSingleRequest;
      try {
        const geminiKey = await loadGeminiKey();
        const answer = await chatAskSingle(
          req.question, req.profile, req.jobDescription || "", req.style, !!req.force, geminiKey,
        );
        return { answer } satisfies ChatAskSingleResponse;
      } catch (err) {
        return { error: String(err) } satisfies ChatAskSingleResponse;
      }
    }
    case "CHAT_CLEAR_CACHE":
      await clearChatCache();
      return { ok: true };
    case "DETECT_FIELDS_IN_FRAME":
      return detectFieldsInFrames(sender.tab?.id);
    case "INJECT_FILE":
      return injectFileInMainWorld(
        sender.tab?.id,
        message.payload as { base64: string; fileName: string; mimeType: string }
      );
    case "RELOAD_EXTENSION":
      // Reload after a brief delay so the sender can finish receiving our ack.
      // chrome.runtime.reload() kills both service worker + every content
      // script; user clicks the icon again and the onClicked handler above
      // auto-reinjects the fresh bundle on the active tab.
      setTimeout(() => { try { chrome.runtime.reload(); } catch { /* ignore */ } }, 150);
      return { ok: true };
    default: return null;
  }
}

// ── File injection into page's MAIN world ────────────────────────────────────
// Content scripts run in an isolated JS world. Object.defineProperty on
// inp.files there is invisible to the page's React handlers. This function
// uses chrome.scripting.executeScript(world:"MAIN") to run the injection
// in the page's actual JS context, where React CAN see our files.

async function injectFileInMainWorld(
  tabId: number | undefined,
  { base64, fileName, mimeType }: { base64: string; fileName: string; mimeType: string }
): Promise<{ ok: boolean; strategy?: string; reason?: string }> {
  if (!tabId) return { ok: false, reason: "no tabId" };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      // Runs in the PAGE's JS context — no imports, no closures, no console spam.
      func: (b64: string, fName: string, fMime: string) => {
        try {
          const byteChars = atob(b64);
          const bytes = new Uint8Array(byteChars.length);
          for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
          const blob = new Blob([bytes], { type: fMime });
          const file = new File([blob], fName, { type: fMime, lastModified: Date.now() });
          const dt = new DataTransfer();
          dt.items.add(file);

          const allInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
          const resumeInp = allInputs.find(i =>
            /resume/i.test(i.id) || /resume/i.test(i.name) || /resume/i.test(i.getAttribute("aria-label") ?? "")
          ) ?? allInputs[0];
          if (!resumeInp) return { ok: false, reason: "no file input found" };
          if (resumeInp.disabled) return { ok: false, reason: "file input is disabled" };

          try {
            Object.defineProperty(resumeInp, "files", { value: dt.files, configurable: true, writable: true });
          } catch (e) {
            return { ok: false, reason: `defineProperty failed: ${String(e)}` };
          }

          // Walk React fiber tree to call onChange / onDrop directly
          const fiberKey = Object.keys(resumeInp).find(k =>
            k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance") || k.startsWith("_reactFiber")
          );
          if (fiberKey) {
            let node = (resumeInp as Record<string, unknown>)[fiberKey] as Record<string, unknown> | null;
            for (let depth = 0; depth < 40 && node; depth++) {
              const props = (node["memoizedProps"] ?? node["pendingProps"]) as Record<string, unknown> | undefined;
              if (typeof props?.["onChange"] === "function") {
                try {
                  (props["onChange"] as (e: unknown) => void)({
                    target: resumeInp, currentTarget: resumeInp,
                    preventDefault: () => {}, stopPropagation: () => {},
                    nativeEvent: new Event("change"), type: "change",
                    persist: () => {}, isPersistent: () => true,
                    isDefaultPrevented: () => false, isPropagationStopped: () => false,
                  });
                  return { ok: true, strategy: `react-onChange-depth-${depth}` };
                } catch { /* try next */ }
              }
              if (typeof props?.["onDrop"] === "function") {
                try {
                  (props["onDrop"] as (e: unknown) => void)({
                    dataTransfer: dt, preventDefault: () => {}, stopPropagation: () => {},
                    nativeEvent: new DragEvent("drop"), type: "drop",
                    persist: () => {}, isPersistent: () => true,
                    isDefaultPrevented: () => false, isPropagationStopped: () => false,
                  });
                  return { ok: true, strategy: `react-onDrop-depth-${depth}` };
                } catch { /* try next */ }
              }
              node = node["return"] as Record<string, unknown> | null;
            }
          }

          // Fallback: native DOM events
          resumeInp.dispatchEvent(new Event("change", { bubbles: true }));
          resumeInp.dispatchEvent(new InputEvent("input", { bubbles: true }));
          if ((resumeInp.files?.length ?? 0) > 0) return { ok: true, strategy: "dom-events" };
          return { ok: false, reason: "page rejected file after DOM events" };
        } catch (e) {
          return { ok: false, reason: String(e) };
        }
      },
      args: [base64, fileName, mimeType],
    });
    const result = results?.[0]?.result as { ok: boolean; strategy?: string; reason?: string } | null;
    return result ?? { ok: false, reason: "executeScript returned no result" };
  } catch (e) {
    return { ok: false, reason: `executeScript threw: ${String(e)}` };
  }
}

// Inject detection into all frames of the tab and aggregate results.
async function detectFieldsInFrames(tabId?: number): Promise<{ fields: SerializedField[] }> {
  if (!tabId) return { fields: [] };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        // This runs in each frame. Return serialized field info.
        const SELECTOR = [
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',
          "select", "textarea",
        ].join(", ");
        return Array.from(document.querySelectorAll<HTMLElement>(SELECTOR)).map((el) => {
          if (!el.id) el.id = `gx-${Math.random().toString(36).slice(2, 8)}`;
          const inputEl = el as HTMLInputElement;
          const label = (() => {
            if (el.id) {
              try {
                const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                if (lbl) return (lbl as HTMLElement).innerText.trim();
              } catch { /* ignore */ }
            }
            const ariaLbl = el.getAttribute("aria-label");
            if (ariaLbl) return ariaLbl.trim();
            const parentLbl = el.closest("label");
            if (parentLbl) {
              const c = parentLbl.cloneNode(true) as HTMLElement;
              c.querySelectorAll("input,select,textarea").forEach(x => x.remove());
              return c.innerText.trim();
            }
            return inputEl.placeholder || inputEl.name || "";
          })();
          const tag = el.tagName.toLowerCase();
          const type = tag === "input" ? (inputEl.type || "text") : tag;
          const options = tag === "select"
            ? Array.from((el as HTMLSelectElement).options).map(o => o.text.trim()).filter(t => t && !/^(select|--|choose)/i.test(t))
            : undefined;
          return { id: el.id, label, type, tagName: tag.toUpperCase(), placeholder: inputEl.placeholder ?? "", name: inputEl.name ?? "", ariaLabel: el.getAttribute("aria-label") ?? "", options };
        });
      },
    });
    const fields: SerializedField[] = [];
    const seen = new Set<string>();
    for (const r of results) {
      for (const f of (r.result ?? []) as SerializedField[]) {
        if (f.label || f.name || f.placeholder) {
          if (!seen.has(f.id)) { seen.add(f.id); fields.push(f); }
        }
      }
    }
    return { fields };
  } catch (err) {
    console.warn("[FillR] detectFieldsInFrames error:", err);
    return { fields: [] };
  }
}


// ── Custom answer matching ────────────────────────────────────────────────────
// Check whether any user-defined keyword matches this field's label text.
// Returns the stored answer string, or null if no match.
//
// Strategy:
//   1. Exact substring match (fast, primary path)
//   2. Word-by-word match — handles typos in part of the keyword. If the
//      keyword has multiple ≥4-char words, accept when ≥50% of them appear
//      in the field haystack. Example: keyword "sexual oreintation" (typo)
//      still matches a form labelled "sexual orientation" because "sexual"
//      hits and that's 1/2 ≥ 50%.

function matchCustomAnswer(field: SerializedField, customAnswers: import("../shared/types").CustomAnswer[]): string | null {
  if (!customAnswers.length) return null;
  const haystack = [field.label, field.placeholder, field.name, field.ariaLabel]
    .join(" ").toLowerCase();
  for (const ca of customAnswers) {
    const kw = ca.keyword.trim().toLowerCase();
    if (!kw || !ca.value.trim()) continue;

    // 1. Exact substring (existing behaviour — wins fast)
    if (haystack.includes(kw)) return ca.value;

    // 2. Word-level fuzzy match (typo-tolerant). Only kick in for multi-word
    //    keywords with at least one significant (≥4-char) word.
    const significantWords = kw.split(/\s+/).filter((w) => w.length >= 4);
    if (significantWords.length >= 2) {
      const hits = significantWords.filter((w) => haystack.includes(w)).length;
      if (hits / significantWords.length >= 0.5) return ca.value;
    } else if (significantWords.length === 1) {
      // Single-word keyword that wasn't a substring → require it to appear
      // as a whole word in the haystack
      const w = significantWords[0];
      if (new RegExp(`\\b${w}\\b`, "i").test(haystack)) return ca.value;
    }
  }
  return null;
}

// ── Candidate-info matching ───────────────────────────────────────────────────
// Synonym dictionary that maps a CandidateInfo field to a list of regex patterns.
// At fill-time, each form field's label is tested against these patterns. The
// first matching CandidateInfo entry's value wins. This is the regex-based
// "AI replacement" — covers EEO, behavioral, identifier, and pay questions
// without needing a Gemini call per field.

const CANDIDATE_INFO_RULES: { key: keyof CandidateInfo; patterns: RegExp[] }[] = [
  // ── Identifiers ────────────────────────────────────────────────────────────
  { key: "dateOfBirth", patterns: [
    /date[\s_-]?of[\s_-]?birth/i, /\bdob\b/i, /birth[\s_-]?date/i, /birthday/i,
  ]},
  { key: "panNumber", patterns: [
    /\bpan[\s_-]?(number|card|no|id)?\b/i, /permanent[\s_-]?account[\s_-]?number/i,
  ]},
  { key: "aadharNumber", patterns: [
    /aadha?r/i, /\buid[\s_-]?number/i, /unique[\s_-]?id/i,
  ]},
  { key: "driversLicenseNumber", patterns: [
    /driver'?s?[\s_-]?licen[sc]e/i, /\bdl[\s_-]?(number|no)/i,
  ]},

  // ── Compensation ───────────────────────────────────────────────────────────
  { key: "currentPay", patterns: [
    /current[\s_-]?(salary|pay|ctc)/i, /current[\s_-]?compensation/i,
    /existing[\s_-]?(salary|ctc)/i, /present[\s_-]?(salary|ctc)/i,
  ]},
  { key: "currentPayBonus", patterns: [
    /current[\s_-]?bonus/i, /(bonus|tips|incentive).*current/i, /variable[\s_-]?pay/i,
  ]},
  { key: "expectedPayMin", patterns: [
    /expected[\s_-]?(salary|pay|ctc)[\s_-]?(min|from|low)/i,
    /minimum[\s_-]?(expected|salary)/i, /salary[\s_-]?range[\s_-]?(min|from)/i,
  ]},
  { key: "expectedPayMax", patterns: [
    /expected[\s_-]?(salary|pay|ctc)[\s_-]?(max|to|high)/i,
    /maximum[\s_-]?(expected|salary)/i, /salary[\s_-]?range[\s_-]?(max|to)/i,
  ]},

  // ── Marketing / preferences ────────────────────────────────────────────────
  { key: "jobProfile", patterns: [
    /\bjob[\s_-]?profile\b/i, /position[\s_-]?applied/i, /role[\s_-]?applying/i,
  ]},
  { key: "preferredLocation", patterns: [
    /preferred[\s_-]?location/i, /preferred[\s_-]?(city|state)/i,
    /relocation[\s_-]?preference/i,
  ]},

  // ── Work authorization ────────────────────────────────────────────────────
  { key: "requiresSponsorship", patterns: [
    /sponsor/i, /require.*sponsor/i, /need.*sponsor/i,
    /sponsor.*required/i, /visa.*sponsor/i, /h[\s-]?1[\s-]?b/i,
  ]},
  { key: "legallyAuthorizedToWork", patterns: [
    /legally[\s_-]?authoriz/i, /authorized[\s_-]?to[\s_-]?work/i,
    /right[\s_-]?to[\s_-]?work/i, /eligible[\s_-]?to[\s_-]?work/i,
    /work[\s_-]?authorization/i, /permitted[\s_-]?to[\s_-]?work/i,
  ]},
  { key: "visaStatus", patterns: [
    /visa[\s_-]?status/i, /visa[\s_-]?type/i, /immigration[\s_-]?status/i,
    /work[\s_-]?permit/i, /residency[\s_-]?status/i,
  ]},
  { key: "willingToRelocate", patterns: [
    /relocat/i, /willing.*move/i, /open.*reloc/i,
  ]},

  // ── Demographics (EEO) ────────────────────────────────────────────────────
  { key: "gender", patterns: [
    /\bgender\b/i, /\bsex\b(?!ual)/i, /male.*female/i,
  ]},
  { key: "pronouns", patterns: [
    /pronoun/i, /\bhe\/him\b/i, /\bshe\/her\b/i, /\bthey\/them\b/i,
  ]},
  { key: "sexualOrientation", patterns: [
    /sexual[\s_-]?orientation/i, /\borientation\b/i, /\blgbt(q|qia)?\b/i,
    /\bidentify[\s_-]?my[\s_-]?(sexual[\s_-]?)?orientation/i,
  ]},
  { key: "disability", patterns: [
    /\bdisabilit/i, /\bdisabled\b/i, /impairment/i, /chronic[\s_-]?condition/i,
  ]},
  { key: "veteranStatus", patterns: [
    /\bveteran/i, /protected[\s_-]?veteran/i, /military[\s_-]?service/i,
    /armed[\s_-]?forces/i,
  ]},
  { key: "race", patterns: [
    /\brace\b/i, /\bracial\b/i,
  ]},
  { key: "ethnicity", patterns: [
    /ethnicit/i, /ethnic[\s_-]?background/i,
  ]},
  { key: "hispanicOrLatino", patterns: [
    /hispanic/i, /latino/i, /latin[\s_-]?american/i, /latinx/i,
  ]},

  // ── Behavioral consents ───────────────────────────────────────────────────
  { key: "drugTestConsent", patterns: [
    /drug[\s_-]?test/i, /drug[\s_-]?screen/i, /substance[\s_-]?test/i,
  ]},
  { key: "backgroundCheckConsent", patterns: [
    /background[\s_-]?check/i, /background[\s_-]?verification/i,
    /\bbgv\b/i, /reference[\s_-]?check/i,
  ]},
  { key: "is18OrOlder", patterns: [
    /18[\s_-]?(or|years|year)[\s_-]?(older|old|over)/i, /at[\s_-]?least[\s_-]?18/i,
    /legal[\s_-]?(age|working[\s_-]?age)/i, /minimum[\s_-]?age/i,
  ]},
  { key: "hasCriminalRecord", patterns: [
    /criminal[\s_-]?record/i, /criminal[\s_-]?history/i, /arrest[\s_-]?record/i,
  ]},
  { key: "convictedOfFelony", patterns: [
    /felony/i, /convict/i, /\bfelon\b/i, /pleaded[\s_-]?guilty/i,
  ]},
  { key: "relativesAtCompany", patterns: [
    /\brelative/i, /family[\s_-]?member/i, /blood[\s_-]?relat/i,
    /spouse.*employ/i, /\bnepotism\b/i,
  ]},
  { key: "previouslyEmployed", patterns: [
    /previously[\s_-]?(employed|worked)/i, /former[\s_-]?employee/i,
    /worked[\s_-]?(here|with[\s_-]?us|for[\s_-]?us)[\s_-]?before/i,
    /past[\s_-]?employee/i, /returning[\s_-]?employee/i,
  ]},

  // ── Schedule preferences ──────────────────────────────────────────────────
  { key: "workSchedule", patterns: [
    /work[\s_-]?schedule/i, /shift[\s_-]?preference/i, /work[\s_-]?type/i,
    /full[\s_-]?time/i, /part[\s_-]?time/i, /employment[\s_-]?type/i,
    // Question-form phrasings used by ATS forms (S&P, Workday, etc.)
    /types?[\s_-]?of[\s_-]?schedules?/i, /schedules?[\s_-]?you[\s_-]?are[\s_-]?willing/i,
    /willing[\s_-]?to[\s_-]?work[\s_-]?(?:\(|\b)/i,
  ]},
  { key: "willingToWorkShifts", patterns: [
    /work[\s_-]?(in|on)[\s_-]?shifts/i, /shift[\s_-]?work/i,
    /night[\s_-]?shift/i, /flexible[\s_-]?hours/i, /rotational[\s_-]?shift/i,
  ]},
  { key: "willingToTravel", patterns: [
    /willing[\s_-]?to[\s_-]?travel/i, /travel[\s_-]?requirement/i,
    /open[\s_-]?to[\s_-]?travel/i,
  ]},
  { key: "noticePeriod", patterns: [
    /notice[\s_-]?period/i, /available[\s_-]?to[\s_-]?(start|join)/i,
    /when[\s_-]?can[\s_-]?you[\s_-]?(start|join)/i, /earliest[\s_-]?start/i,
    /joining[\s_-]?date/i, /availability/i, /how[\s_-]?soon/i,
  ]},

  // ── Source attribution ────────────────────────────────────────────────────
  { key: "howHeardAboutUs", patterns: [
    // Permissive: any "how" followed by any "hear/learn/find/know" — words can
    // be anywhere in between (handles "How did you INITIALLY hear", "How did
    // you first learn", "How did you come to know about us", etc.)
    /\bhow\b[\s\S]{0,60}\b(hear|learn|find|know|come\s+to)\b/i,
    /\b(hear|learn|heard|learnt)\b[\s\S]{0,40}\babout\b/i,
    /referral[\s_-]?source/i, /\bsource\b/i,
    /where[\s_-]?did[\s_-]?you[\s_-]?(hear|learn|find)/i,
  ]},
  { key: "referrerName", patterns: [
    /referr(er|al)[\s_-]?name/i, /\bwho[\s_-]?referred\b/i,
    /referred[\s_-]?by/i,
  ]},
];

// Defaults for fields that always need *some* answer even if the candidate
// hasn't specified one. The auto-fill picks the closest dropdown option later
// (bestMatch Tier 1.6 maps these prefer-not phrasings to whatever the form
// uses — "I don't wish to answer" / "Decline to self-identify" / etc.)
const CANDIDATE_INFO_DEFAULTS: Partial<Record<keyof CandidateInfo, string>> = {
  // Source / schedule / behavioral — practical defaults
  howHeardAboutUs:           "LinkedIn",
  workSchedule:              "Full-time",
  willingToWorkShifts:       "yes",
  willingToTravel:           "yes",
  is18OrOlder:               "yes",
  drugTestConsent:           "yes",
  backgroundCheckConsent:    "yes",
  legallyAuthorizedToWork:   "yes",
  hasCriminalRecord:         "no",
  convictedOfFelony:         "no",
  relativesAtCompany:        "no",
  previouslyEmployed:        "no",
  // Demographics — always default to "prefer not to answer" / decline so the
  // user never accidentally discloses something they didn't intend. They can
  // override by filling the field in their candidate info.
  gender:                    "I prefer not to answer",
  sexualOrientation:         "I don't wish to answer",
  disability:                "I don't wish to answer",
  veteranStatus:             "I am not a protected veteran",
  race:                      "I don't wish to answer",
  ethnicity:                 "I don't wish to answer",
  hispanicOrLatino:          "I don't wish to answer",
};

function matchCandidateInfo(field: SerializedField, info: CandidateInfo | null): string | null {
  if (!info) return null;
  const haystack = [field.label, field.placeholder, field.name, field.ariaLabel]
    .join(" ").toLowerCase();
  for (const { key, patterns } of CANDIDATE_INFO_RULES) {
    if (patterns.some((p) => p.test(haystack))) {
      const raw = info[key];
      if (Array.isArray(raw))      return raw.join(", ");
      if (typeof raw === "string" && raw.trim()) return raw.trim();
      // Field matched the rule but has no value — return a safe default if defined
      const def = CANDIDATE_INFO_DEFAULTS[key];
      if (def) return def;
      return null;
    }
  }
  return null;
}

// ── Acknowledgement / consent checkbox detection ─────────────────────────────
// Many ATS forms include "Acknowledge/Confirm" type checkboxes for AI-policy,
// privacy, terms, etc. They're not EEO and don't match any profile field, but
// the user almost always wants them checked. Match positive phrasings only —
// never auto-check "I do not agree" / "decline" / "opt out" type boxes.

function isAcknowledgementCheckbox(field: SerializedField): boolean {
  const isCheckboxType = field.type === "checkbox" || field.tagName === "INPUT" && field.type === "checkbox";
  if (!isCheckboxType) return false;
  const haystack = [field.label, field.placeholder, field.name, field.ariaLabel].join(" ").toLowerCase();

  // Skip negative phrasings (don't accidentally check "I do not agree")
  if (/\b(do\s+not|don'?t|decline|disagree|opt[\s-]?out|refuse|reject)\b/i.test(haystack)) return false;

  return /\b(acknowledge|i\s+confirm|i\s+agree|i\s+accept|i\s+consent|i\s+certify|i\s+have\s+read|i\s+have\s+reviewed|i\s+understand|terms\s+(and|&)\s+conditions|privacy\s+policy|read\s+(and|&)\s+(agree|accept|understood)|guidelines)\b/i.test(haystack);
}

// ── Field classification (heuristics) ────────────────────────────────────────

function classifyFields(
  fields: SerializedField[],
  profile: UserProfile,
  candidateInfo: CandidateInfo | null = null,
  adminAnswers: { keyword: string; value: string }[] = [],
): FieldMapping[] {
  const customAnswers      = profile.customAnswers ?? [];
  const infoCustomAnswers  = candidateInfo?.customAnswers ?? [];

  // Diagnostic trace — one short line per field showing how it was
  // classified and what value (if any) the filler will write. Surfaces in
  // the service-worker DevTools console (chrome://extensions → inspect
  // service worker). Helps the user / developer answer "why didn't this
  // dropdown fill?" without having to instrument anything per page.
  const trace: { label: string; source: string; key: string | null; value: string }[] = [];

  const mappings = fields.map((field) => {
    const labelPreview = (field.label || field.placeholder || field.name || "(no label)").slice(0, 80);
    if (field.isFileUpload) {
      trace.push({ label: labelPreview, source: "file-upload", key: null, value: "" });
      return { fieldId: field.id, profileKey: null, value: "", skipped: true, skipReason: "File upload — manual upload required" };
    }

    if (shouldSkip(field)) {
      trace.push({ label: labelPreview, source: "explicit-skip", key: null, value: "" });
      return { fieldId: field.id, profileKey: null, value: "", skipped: true, skipReason: "Field intentionally skipped" };
    }

    // Priority 0: auto-tick acknowledgement / consent / terms checkboxes
    if (isAcknowledgementCheckbox(field)) {
      trace.push({ label: labelPreview, source: "ack-checkbox", key: null, value: "yes" });
      return { fieldId: field.id, profileKey: null, value: "yes" };
    }

    // Priority 1: profile custom answers
    let v = matchCustomAnswer(field, customAnswers);
    if (v !== null) {
      trace.push({ label: labelPreview, source: "custom-answer", key: null, value: v });
      return { fieldId: field.id, profileKey: null, value: v };
    }

    // Priority 1b: admin questions (questions.json on GitHub) — user's
    // saved answers are matched against form labels with the same fuzzy logic.
    v = matchCustomAnswer(field, adminAnswers.map(a => ({ id: "", keyword: a.keyword, value: a.value })));
    if (v !== null) {
      trace.push({ label: labelPreview, source: "admin-answer", key: null, value: v });
      return { fieldId: field.id, profileKey: null, value: v };
    }

    // Priority 2: candidate-info file custom answers
    v = matchCustomAnswer(field, infoCustomAnswers);
    if (v !== null) {
      trace.push({ label: labelPreview, source: "ci-custom-answer", key: null, value: v });
      return { fieldId: field.id, profileKey: null, value: v };
    }

    // Priority 3: candidate-info structured fields (EEO / pay / identifiers)
    v = matchCandidateInfo(field, candidateInfo);
    if (v !== null) {
      trace.push({ label: labelPreview, source: "candidate-info", key: null, value: v });
      return { fieldId: field.id, profileKey: null, value: v };
    }

    // Priority 4: resume profile heuristic match
    const key = heuristicMatch(field);
    if (!key) {
      // Silent no-op — the extension simply isn't responsible for this field
      // (random page UI, sidebar links, settings buttons, etc.). NOT marked
      // as `skipped`, so it stays out of the panel's Skipped list. Only
      // intentional skips (file upload, password, etc.) above set that flag.
      trace.push({ label: labelPreview, source: "no-match", key: null, value: "" });
      return { fieldId: field.id, profileKey: null, value: "" };
    }

    const meta: ResolveValueMeta = {};
    const resolved = resolveValue(key, profile, field, meta);
    trace.push({
      label: labelPreview,
      source: meta.usedSmartDefault ? "heuristic+smart-default" : "heuristic",
      key,
      value: resolved,
    });
    return { fieldId: field.id, profileKey: key, value: resolved };
  });

  // Don't log a group when there's nothing to log — keeps the console
  // clean on pages with no detectable fields.
  if (fields.length === 0) return mappings;

  // Single grouped log so it's easy to copy/paste when debugging. Marks
  // smart-default-sourced values with [heuristic+smart-default] so the user
  // can tell the value came from PROFILE_SMART_DEFAULTS rather than from
  // their actual saved profile.
  try {
    const filled = mappings.filter((m) => m.value).length;
    console.groupCollapsed(`[FillR] classifyFields — ${fields.length} field(s), ${filled} with values`);
    for (const t of trace) {
      const status = t.value ? "✓" : "·";
      console.log(`${status} [${t.source}] ${t.key ? "key=" + t.key + " " : ""}value=${JSON.stringify(t.value)}  ←  ${t.label}`);
    }
    console.groupEnd();
  } catch { /* console grouping is non-essential */ }

  return mappings;
}

function shouldSkip(field: SerializedField): boolean {
  const h = [field.label, field.placeholder, field.name, field.ariaLabel].join(" ").toLowerCase();
  if (/extension|ext\b/.test(h)) return true;
  if (/country.*phone|phone.*country|country.*code/.test(h)) return true;
  // Skip search bars, captcha, OTP, and unrelated utility fields
  if (/\bsearch\b/.test(h) && !h.includes("job")) return true;
  if (/captcha|recaptcha/.test(h)) return true;
  if (/one[\s_-]?time|otp\b|verification[\s_-]?code/.test(h)) return true;
  if (/credit[\s_-]?card|card[\s_-]?number|cvv|payment/.test(h)) return true;
  return false;
}

// Sensible fallbacks for common application-form yes/no + short-text
// questions when the user's profile leaves the corresponding field empty.
// The classifier matches a label → profileKey, but resumes almost never
// state "I am willing to relocate" or "I require sponsorship", so those
// profile fields stay "" and Auto-Fill would otherwise skip the dropdown.
//
// These defaults match the most common honest answer for the average
// candidate. Users who need a different answer can override per-field in
// their Profile tab manual edits, or via a custom answer.
const PROFILE_SMART_DEFAULTS: Partial<Record<keyof UserProfile, string>> = {
  workAuthorization:     "yes",
  requiresSponsorship:   "no",
  willingToRelocate:     "yes",
  hasRelativesInCompany: "no",
  noticePeriod:          "2 weeks",
};

// Optional out-param: callers (the classifier diagnostic) can pass this in
// to know whether the returned value came from PROFILE_SMART_DEFAULTS or
// from the user's actual saved profile. Lets the diagnostic distinguish
// "value=yes (from profile)" from "value=yes (from smart default)" so the
// user can tell, when something fills wrong, whether to fix their profile
// or extend the defaults table.
interface ResolveValueMeta { usedSmartDefault?: boolean }

function resolveValue(
  key: keyof UserProfile,
  profile: UserProfile,
  field: SerializedField,
  meta?: ResolveValueMeta,
): string {
  let raw = profile[key];
  if (Array.isArray(raw)) return key === "skills" ? (raw as string[]).join(", ") : "";
  if (typeof raw !== "string" && typeof raw !== "boolean") return "";
  if (typeof raw === "boolean") return raw ? "yes" : "no";

  // Empty profile value? Fall back to a smart default if one applies. This
  // is the difference between "Scanned N dropdowns / Filled 0" and an
  // actually useful Auto-Fill on the work-auth / sponsorship / relocate /
  // notice-period style questions every application asks.
  if (raw === "" && PROFILE_SMART_DEFAULTS[key]) {
    raw = PROFILE_SMART_DEFAULTS[key] as string;
    if (meta) meta.usedSmartDefault = true;
  }

  let value = raw;

  // Title Case for name fields (handles ALL CAPS from resume)
  if (key === "firstName" || key === "lastName") value = toTitleCase(value);

  // Strip country code for phone number fields
  if (key === "phone") value = normalizePhone(value, field);

  // SELECT matching
  if (field.tagName === "SELECT" && field.options?.length) {
    const lower = value.toLowerCase();
    return field.options.find((o) => o.toLowerCase().includes(lower) || lower.includes(o.toLowerCase())) ?? value;
  }

  return value;
}

function toTitleCase(str: string): string {
  if (!str) return str;
  const letters = str.replace(/[^a-zA-Z]/g, "");
  if (!letters.length) return str;
  const upperRatio = (str.match(/[A-Z]/g) ?? []).length / letters.length;
  // Only convert if mostly uppercase (likely ALL CAPS from resume)
  if (upperRatio > 0.6) {
    return str.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return str;
}

function normalizePhone(phone: string, field: SerializedField): string {
  const h = [field.label, field.placeholder, field.name, field.ariaLabel].join(" ").toLowerCase();
  // Don't modify country code fields
  if (/country|code|\+/.test(h)) return phone;
  // Strip leading + and country code (1-3 digits)
  let clean = phone.replace(/^\+\d{1,3}[-\s]?/, "");
  // Keep only digits
  clean = clean.replace(/[^\d]/g, "");
  return clean;
}

type ProfileKey = keyof UserProfile;

// Universal heuristic rules — covers Greenhouse, Lever, Ashby, iCIMS,
// SmartRecruiters, BambooHR, Jobvite, Workday, LinkedIn Easy Apply, and more.
const RULES: { key: ProfileKey; patterns: RegExp[] }[] = [
  { key: "firstName", patterns: [
    /first[\s_-]?name/i, /given[\s_-]?name/i, /fname/i, /forename/i, /prenom/i,
    /^name$/i, // some simple forms just say "Name" — catch as first name
  ]},
  { key: "lastName", patterns: [
    /last[\s_-]?name/i, /family[\s_-]?name/i, /surname/i, /lname/i, /nom\b/i,
  ]},
  { key: "email", patterns: [/e[\s_-]?mail/i, /e-mail/i] },
  { key: "phone", patterns: [
    /phone[\s_-]?number/i, /mobile[\s_-]?number/i, /cell[\s_-]?number/i,
    /telephone[\s_-]?number/i, /\bphone\b/i, /\bmobile\b/i, /\bcell\b/i,
    /\btel\b/i, /contact[\s_-]?number/i,
  ]},
  { key: "city", patterns: [
    /\bcity\b/i, /\btown\b/i, /locality/i, /\bsuburb\b/i,
    /location[\s_-]?\(city\)/i, /city[\s_-]?of[\s_-]?residence/i,
    // Greenhouse / Lever / generic "Location" text inputs map to city
    /^location$/i, /\bcurrent[\s_-]?location\b/i, /\bresidence[\s_-]?city\b/i,
    /job[\s_-]?location/i,
  ]},
  { key: "state", patterns: [
    /\bstate\b/i, /\bprovince\b/i, /\bregion\b/i, /\bprefecture\b/i,
  ]},
  { key: "country", patterns: [
    // Match ONLY when "country" is the actual subject of the question — not
    // when it appears mid-sentence in another question (e.g. "...require
    // sponsorship by S&P Global work within the country in which you are
    // applying?" was previously hijacking the country field). Require one
    // of: standalone label, "your country", "country of residence/birth/
    // citizenship/origin", or "select country" at the START.
    /^(\s*(your|current|primary|home|select)\s+)?country\s*\*?\s*$/i,
    /\bcountry\s+of\s+(residence|citizenship|origin|birth|nationality)/i,
    /^country\s*[:.-]/i,
    /\bnation(?:ality)?\b/i,
  ]},
  { key: "zipCode", patterns: [/zip/i, /postal/i, /post[\s_-]?code/i, /pincode/i] },
  { key: "linkedinUrl", patterns: [
    /linkedin/i, /linked[\s_-]?in/i,
  ]},
  { key: "portfolioUrl", patterns: [
    /portfolio/i, /personal[\s_-]?url/i, /personal[\s_-]?website/i,
    /\bwebsite\b/i, /github/i, /\burl\b/i, /\blink\b/i,
  ]},
  { key: "yearsOfExperience", patterns: [
    /years[\s_-]?of[\s_-]?exp/i, /experience[\s_-]?years/i,
    /total[\s_-]?exp/i, /work[\s_-]?exp.*years/i,
  ]},
  { key: "currentJobTitle", patterns: [
    /job[\s_-]?title/i, /current[\s_-]?title/i, /\btitle\b/i,
    /\bposition\b/i, /current[\s_-]?role/i, /current[\s_-]?position/i,
    /designation/i,
  ]},
  { key: "currentCompany", patterns: [
    /current[\s_-]?company/i, /current[\s_-]?employer/i,
    /\bemployer\b/i, /\bcompany\b/i, /\borganization\b/i, /\borganisation\b/i,
    /where[\s_-]?do[\s_-]?you[\s_-]?work/i,
  ]},
  { key: "highestDegree", patterns: [
    /highest[\s_-]?degree/i, /education[\s_-]?level/i, /\bdegree\b/i,
    /qualification/i, /academic[\s_-]?level/i,
  ]},
  { key: "fieldOfStudy", patterns: [
    /field[\s_-]?of[\s_-]?study/i, /\bmajor\b/i, /specializ/i, /discipline/i,
    /area[\s_-]?of[\s_-]?study/i, /course[\s_-]?of[\s_-]?study/i,
  ]},
  { key: "universityName", patterns: [
    /university/i, /\bcollege\b/i, /institution/i, /\bschool\b/i,
    /alma[\s_-]?mater/i, /attended/i,
  ]},
  { key: "graduationYear", patterns: [
    /graduation[\s_-]?year/i, /year[\s_-]?of[\s_-]?grad/i, /grad[\s_-]?year/i,
    /completion[\s_-]?year/i, /expected.*grad/i, /class[\s_-]?of/i,
  ]},
  { key: "visaStatus", patterns: [
    /visa[\s_-]?status/i, /visa[\s_-]?type/i, /immigration[\s_-]?status/i,
    /work[\s_-]?permit/i, /residency[\s_-]?status/i,
  ]},
  { key: "requiresSponsorship", patterns: [
    /sponsorship/i, /require.*sponsor/i, /need.*sponsor/i,
    /sponsor.*required/i, /visa.*sponsor/i, /h[\s-]?1[\s-]?b/i,
  ]},
  { key: "workAuthorization", patterns: [
    /legally[\s_-]?authoriz/i, /authorized[\s_-]?to[\s_-]?work/i,
    /right[\s_-]?to[\s_-]?work/i, /eligible[\s_-]?to[\s_-]?work/i,
    /work[\s_-]?authorization/i, /permitted[\s_-]?to[\s_-]?work/i,
  ]},
  { key: "willingToRelocate", patterns: [
    /relocat/i, /willing.*move/i, /open.*reloc/i,
  ]},
  { key: "noticePeriod", patterns: [
    /notice[\s_-]?period/i, /available[\s_-]?to[\s_-]?(start|join)/i,
    /when[\s_-]?can[\s_-]?you[\s_-]?start/i, /earliest[\s_-]?start/i,
    /joining[\s_-]?date/i, /start[\s_-]?date/i, /availability/i,
    /how[\s_-]?soon/i,
  ]},
  { key: "expectedSalary", patterns: [
    /expected[\s_-]?salary/i, /desired[\s_-]?salary/i, /salary[\s_-]?expect/i,
    /compensation[\s_-]?expect/i, /\bctc\b/i, /salary[\s_-]?requirement/i,
    /annual[\s_-]?salary/i, /target[\s_-]?salary/i, /pay[\s_-]?expect/i,
    /wage[\s_-]?expect/i,
    // Phrase-style salary questions on ATS forms — "desired annual gross
    // base salary", "annual base compensation", "base salary in your
    // local currency", etc.
    /desired[\s_-]?(annual|gross|base|total)?[\s_-]*(annual|gross|base|total)?[\s_-]*(salary|compensation|pay)/i,
    /(annual|gross|base)[\s_-]?(annual|gross|base)?[\s_-]?(salary|compensation|pay)/i,
    /base[\s_-]?compensation/i, /salary[\s_-]?in[\s_-]?your[\s_-]?local/i,
  ]},
  { key: "summary", patterns: [
    /\bsummary\b/i, /cover[\s_-]?letter/i, /about[\s_-]?yourself/i,
    /tell[\s_-]?us[\s_-]?about/i, /motivation/i, /why[\s_-]?do[\s_-]?you/i,
    /additional[\s_-]?info/i, /additional[\s_-]?note/i, /personal[\s_-]?statement/i,
    /message\b/i,
  ]},
  { key: "skills", patterns: [
    /\bskills?\b/i, /competenc/i, /expertise/i, /key[\s_-]?skills/i,
    /technical[\s_-]?skills/i, /proficienc/i,
  ]},
];

function heuristicMatch(field: SerializedField): ProfileKey | null {
  // Strip required markers before matching — e.g. "Phone*" → "Phone"
  const clean = (s: string) => s.replace(/[*†‡]/g, "").replace(/\(required\)/gi, "").trim();
  const haystack = [clean(field.label), clean(field.placeholder), field.name, field.ariaLabel].join(" ").toLowerCase();
  for (const { key, patterns } of RULES) {
    if (patterns.some((p) => p.test(haystack))) return key;
  }
  return null;
}
