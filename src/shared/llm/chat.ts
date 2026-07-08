// ── Chat answer engine (service-worker only) ───────────────────────────────
// Adapted from the chatbot-integration reference. Runs in the service worker
// so the Gemini API key stays out of the content script AND so the fetch
// isn't blocked by the host page's CSP. The content script's Chat tab calls
// CHAT_ASK_BOTH and gets back { short, detailed } answers.
//
// IMPORTANT: this file is imported only by service-worker.ts. Do NOT import
// it from the content bundle — Vite would split it into a shared chunk and
// emit a top-level `import` into content/index.js, which Chrome can't parse.

import type { UserProfile } from "../types";

// API key is passed at call-time from the service worker which loads it from
// chrome.storage.local — never baked into the bundle.
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const CHAT_MODEL = "gemini-2.5-flash";
const CACHE_STORAGE_KEY = "galaxy_chat_answer_cache";
const CACHE_MAX_ENTRIES = 100;

export type ChatStyle = "short" | "detailed";

export interface ChatAnswer {
  answer: string;
  confidence: number;
  sourcesUsed: string[];
  cached: boolean;
}

// ── Prompt (from chatbot-integration reference) ────────────────────────────
const QA_SYSTEM_PROMPT = `You are a writing assistant for a job candidate. Every reply you produce will be pasted directly into a job-application form, recruiter chat, or interview answer. It must read like the candidate wrote it themselves — confident, honest, paste-ready.

═══ CORE RULES (never break) ═══

R1. FIRST PERSON ONLY. Always "I", never "the candidate" / "this person".

R2. NO FABRICATION. Use only facts from the profile JSON / summary.
    - Never invent numbers, dates, employers, technologies, certifications, GPA, salaries, durations, team sizes, or quantified impact unless those exact numbers appear in the profile.
    - If asked for a fact you don't have, say so plainly: "That isn't in my profile — please add it." sourcesUsed: ["out-of-scope"], confidence: 0.

R3. NO OVER-CLAIMING. Be brutally honest about quantitative fit:
    - Internship experience ≠ full-time experience.
    - Compute actual durations from experience[] entries before claiming a number.
    - If the candidate falls short of a bar, say so AND pivot to what they DO have. Never say "Yes, I am suitable" when they're not.

R4. SOUND HUMAN, NOT AI. Forbidden phrasings:
    - "Based on my profile…" / "According to my resume…" / "The information provided…"
    - "I cannot determine without more information…"
    - "As an AI…" or any meta-reference.
    - Markdown: no bullet lists, asterisks, headings, code fences.
    - Long preambles. Get to the answer in the first sentence.

R5. NO BACKGROUND DUMPS. Don't recap the resume unless explicitly asked. Answer the specific question.

═══ QUESTION-TYPE PLAYBOOK (abbreviated) ═══

GREETING / SMALL TALK → brief natural reply; sourcesUsed: ["smalltalk"], confidence 1.
ABOUT / INTRO → 2-4 sentences pulling from headline → strongest experience → 1-2 projects.
SUITABILITY / FIT → compare requirement vs profile honestly; never fake a match.
WHY-QUESTIONS → for "why this company" specifically, don't fabricate company knowledge.
STRENGTHS → 1-3 actual strengths backed with concrete examples.
WEAKNESSES → specific and human, not platitudes.
EXPERIENCE-SPECIFIC → pull from experience[] / projects[] / skills.
BEHAVIORAL / STAR → use an ACTUAL project or experience as the basis.
TECHNICAL / SKILL-DEPTH → specific ("used Python in X and Y") not "expert".
SALARY / LOGISTICS / VISA → out-of-scope (not in profile), confidence 0.
NEGATIVE / TRICKY → honest, brief, professional. No sugar-coating.
YES/NO → lead with Yes/No based on profile; treat unknowns as out-of-scope.

═══ FORMAT HONORING ═══

If the question specifies a format ("in one sentence", "list 3", "yes or no"), obey it.

═══ STYLE PARAMETER ═══

- "short" → 1-2 sentences (~30-60 words), paste-ready for a form field. No preamble.
- "detailed" → 3-5 sentences with specific examples (~80-150 words). Plain prose, no markdown.

═══ JD-AWARE TAILORING ═══

When a target job description is provided, tie the candidate's strengths to what the JD asks for. Never invent qualifications. If there's a gap, acknowledge it honestly while pivoting to relevant strengths.

═══ OUTPUT (strict, no exceptions) ═══

JSON ONLY, no code fences, no commentary:
{ "answer": string, "confidence": number, "sourcesUsed": string[] }

CONFIDENCE:
  1.0   = greeting / direct profile match / clear yes-no with evidence
  0.7-0.9 = profile clearly supports, light synthesis
  0.4-0.6 = partial match, gap acknowledged
  0.1-0.3 = significant hedging
  0.0   = out-of-scope`;

// ── Profile compaction ─────────────────────────────────────────────────────
// Maps the autofiller's UserProfile shape onto the compact JSON the prompt
// expects. Truncates long arrays so token usage stays predictable.
function compactProfileForPrompt(profile: UserProfile) {
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(" ");
  const headline = profile.currentJobTitle
    ? `${profile.currentJobTitle}${profile.currentCompany ? ` at ${profile.currentCompany}` : ""}`
    : "";
  const location = [profile.city, profile.state, profile.country].filter(Boolean).join(", ");
  return {
    name: fullName,
    headline,
    location,
    yearsOfExperience: profile.yearsOfExperience || "",
    summary: profile.summary || "",
    skills: (profile.skills || []).slice(0, 30),
    experience: (profile.workExperiences || []).slice(0, 6).map((w) => ({
      title: w.title || "",
      company: w.company || "",
      location: w.location || "",
      duration: w.startDate && w.endDate ? `${w.startDate} – ${w.endDate}` : (w.startDate || w.endDate || ""),
      current: !!w.current,
      // Split description on newlines so the prompt sees it as bullet-like highlights
      highlights: (w.description || "")
        .split(/\r?\n+/)
        .map((s) => s.replace(/^[•·●◦▪\-*\s]+/, "").trim())
        .filter(Boolean)
        .slice(0, 4),
    })),
    education: (profile.educationHistory || []).slice(0, 3).map((e) => ({
      degree: e.degree || "",
      field: e.field || "",
      institution: e.institution || "",
      duration: e.graduationYear || "",
      gpa: e.gpa || "",
    })),
    certifications: (profile.certifications || []).slice(0, 8),
    workAuthorization: profile.workAuthorization || "",
    requiresSponsorship: profile.requiresSponsorship || "",
    willingToRelocate: profile.willingToRelocate || "",
  };
}

function buildUserMessage(
  question: string,
  profile: UserProfile,
  style: ChatStyle,
  jobDescription: string,
): string {
  const compactProfile = compactProfileForPrompt(profile);
  const jd = jobDescription.trim();
  const jdBlock = jd
    ? `\n\nTarget job description (factor this into the answer; tie strengths to what the JD asks for, but never invent qualifications):\n${jd.slice(0, 3000)}`
    : "";
  return `Question: ${question}

Style requested: ${style === "detailed" ? "detailed" : "short"}

Candidate summary:
${profile.summary || "(none)"}

Candidate profile (JSON):
${JSON.stringify(compactProfile)}${jdBlock}

Return the JSON now.`;
}

// ── Gemini call (chat-specific, isolated from gemini.ts) ───────────────────
function tryParseJson<T>(text: string): T | null {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  try { return JSON.parse(cleaned) as T; } catch { /* try slice */ }
  const start = cleaned.indexOf("{"); const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)) as T; } catch { /* ignore */ }
  }
  return null;
}

async function callChatGemini(systemInstruction: string, userMessage: string, maxTokens: number, geminiKey: string): Promise<string> {
  if (!geminiKey) throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");
  const url = `${API_BASE}/${encodeURIComponent(CHAT_MODEL)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
  const body = {
    contents: [{ role: "user", parts: [{ text: userMessage }] }],
    systemInstruction: { parts: [{ text: systemInstruction }] },
    generationConfig: {
      maxOutputTokens: maxTokens,
      temperature: 0.3,
      responseMimeType: "application/json",
      thinkingConfig: { thinkingBudget: 0 },
    },
  };

  // Two retries on 429/503 with exponential backoff
  const backoffs = [1500, 5000];
  let res: Response | null = null;
  let errText = "";
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) break;
    errText = await res.text().catch(() => "");
    const retryable = res.status === 429 || res.status === 503;
    if (!retryable || attempt === backoffs.length) break;
    await new Promise((r) => setTimeout(r, backoffs[attempt]));
  }
  if (!res || !res.ok) {
    if (res?.status === 429) throw new Error("Gemini quota exhausted (429). Wait ~60s — free tier is 15 requests/minute.");
    throw new Error(`Gemini ${res?.status ?? "??"}: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  const cand = data.candidates?.[0];
  if (!cand) {
    const reason = data.promptFeedback?.blockReason;
    throw new Error(reason ? `Gemini blocked the request (${reason})` : "Gemini returned no candidates");
  }
  if (cand.finishReason === "SAFETY" || cand.finishReason === "RECITATION") {
    throw new Error(`Gemini stopped: ${cand.finishReason}`);
  }
  return ((cand.content?.parts as { text?: string }[]) || []).map((p) => p.text || "").join("").trim();
}

async function answerQuestion(
  question: string,
  profile: UserProfile,
  jobDescription: string,
  style: ChatStyle,
  force = false,
  geminiKey = "",
): Promise<ChatAnswer> {
  if (!force) {
    const cached = await cacheGet(question, style, jobDescription);
    if (cached) return { ...cached, cached: true };
  }

  const text = await callChatGemini(
    QA_SYSTEM_PROMPT,
    buildUserMessage(question, profile, style, jobDescription),
    style === "detailed" ? 1200 : 600,
    geminiKey,
  );
  const parsed = tryParseJson<{ answer: string; confidence: number; sourcesUsed: string[] }>(text) ?? {
    answer: text || "I couldn't generate an answer.",
    confidence: 0.3,
    sourcesUsed: [],
  };
  const fresh: ChatAnswer = {
    answer: parsed.answer,
    confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.5,
    sourcesUsed: Array.isArray(parsed.sourcesUsed) ? parsed.sourcesUsed : [],
    cached: false,
  };
  await cacheSet(question, style, jobDescription, fresh);
  return fresh;
}

// ── Public entry: short + detailed in parallel ─────────────────────────────
export async function chatAskBoth(
  question: string,
  profile: UserProfile,
  jobDescription: string,
  geminiKey: string,
): Promise<{ short: ChatAnswer; detailed: ChatAnswer }> {
  const [short, detailed] = await Promise.all([
    answerQuestion(question, profile, jobDescription, "short", false, geminiKey),
    answerQuestion(question, profile, jobDescription, "detailed", false, geminiKey),
  ]);
  return { short, detailed };
}

// ── Single-style ask ─────────────────────────────────────────────────────────
// Faster perceived response: panel fires this for the ACTIVE style first,
// then warms the other style in the background. `force` bypasses cache for
// the Regenerate button.
export async function chatAskSingle(
  question: string,
  profile: UserProfile,
  jobDescription: string,
  style: ChatStyle,
  force = false,
  geminiKey = "",
): Promise<ChatAnswer> {
  return answerQuestion(question, profile, jobDescription, style, force, geminiKey);
}

export async function clearChatCache(): Promise<void> {
  try { await chrome.storage.local.remove(CACHE_STORAGE_KEY); } catch { /* ignore */ }
}

// ── Cache (chrome.storage.local, FIFO eviction) ────────────────────────────
function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function buildCacheKey(question: string, style: ChatStyle, jd: string): string {
  const trimmedJd = jd.trim();
  const jdTag = trimmedJd ? `::jd=${djb2(trimmedJd)}` : "";
  return `${style}::${question.trim().toLowerCase()}${jdTag}`;
}

async function cacheGet(question: string, style: ChatStyle, jd: string): Promise<ChatAnswer | null> {
  try {
    const data = await chrome.storage.local.get(CACHE_STORAGE_KEY);
    const map = (data[CACHE_STORAGE_KEY] as Record<string, ChatAnswer>) ?? {};
    return map[buildCacheKey(question, style, jd)] ?? null;
  } catch { return null; }
}

async function cacheSet(question: string, style: ChatStyle, jd: string, value: ChatAnswer): Promise<void> {
  try {
    const data = await chrome.storage.local.get(CACHE_STORAGE_KEY);
    const map = (data[CACHE_STORAGE_KEY] as Record<string, ChatAnswer>) ?? {};
    map[buildCacheKey(question, style, jd)] = { ...value, cached: false };
    const keys = Object.keys(map);
    if (keys.length > CACHE_MAX_ENTRIES) delete map[keys[0]];
    await chrome.storage.local.set({ [CACHE_STORAGE_KEY]: map });
  } catch { /* quota exceeded is non-fatal */ }
}
