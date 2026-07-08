// ── Gemini client (service-worker only) ────────────────────────────────────
// One-shot calls used to extract structured profile / candidate-info data
// from an uploaded resume or input-file PDF/DOCX. Runs in the service worker
// so the API key is never exposed to page-injected content scripts.
// The key is provided at call-time by the service worker, which loads it
// from chrome.storage.local (set by the user in the Settings tab).

import type { UserProfile, CandidateInfo } from "../types";

// Inlined (not imported from ../parsers/extractText) so Vite doesn't split
// extractText into a shared chunk between the service worker and content
// bundles — content scripts run as CLASSIC scripts and cannot parse `import`.
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// API key is provided at RUNTIME by the user (BYOK — Bring Your Own Key).
// It is loaded from chrome.storage.local in the service worker and passed
// here as a parameter. It is never baked into the extension bundle, never
// sent to any server except Google's own Gemini API endpoint, and never
// leaves the user's device except in that direct API call.

const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
];

function geminiUrl(model: string, key: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
}

// On 429, fall over to the next model immediately — free-tier quotas are
// per-model, so switching beats waiting. After all three exhaust we wait
// once and retry the last model.
async function callGemini(body: object, geminiKey: string, modelIdx = 0): Promise<Response> {
  const model = GEMINI_MODELS[modelIdx] ?? GEMINI_MODELS[0];
  const res = await fetch(geminiUrl(model, geminiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status !== 429) return res;
  if (modelIdx + 1 < GEMINI_MODELS.length) return callGemini(body, geminiKey, modelIdx + 1);
  await new Promise((r) => setTimeout(r, 8000));
  return fetch(geminiUrl(model, geminiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ── Input preparation ──────────────────────────────────────────────────────
// PDF and images go as inline_data. DOCX is text-extracted in the content
// script before reaching us, so the caller passes its extracted text via
// `precomputedText`. Plain-text is decoded inline.

interface GeminiPart { text?: string; inline_data?: { mime_type: string; data: string } }

function buildParts(
  base64: string,
  mimeType: string,
  prompt: string,
  precomputedText?: string,
): GeminiPart[] {
  if (precomputedText) {
    return [{ text: `DOCUMENT TEXT:\n\n${precomputedText}\n\n${prompt}` }];
  }
  if (mimeType === "application/pdf" || mimeType.startsWith("image/")) {
    return [{ inline_data: { mime_type: mimeType, data: base64 } }, { text: prompt }];
  }
  if (mimeType.startsWith("text/")) {
    const text = atob(base64);
    return [{ text: `DOCUMENT TEXT:\n\n${text}\n\n${prompt}` }];
  }
  if (mimeType === DOCX_MIME) {
    throw new Error("DOCX must be passed via precomputedText (extracted in content script)");
  }
  if (mimeType === "application/msword") {
    throw new Error("Legacy .doc files aren't supported. Please re-save as .docx or .pdf.");
  }
  return [{ inline_data: { mime_type: mimeType, data: base64 } }, { text: prompt }];
}

// ── Prompts ────────────────────────────────────────────────────────────────
const RESUME_PROMPT = `You are a resume parser. Extract ALL information from this resume.
Return ONLY a valid JSON object — no markdown, no explanation.

JSON structure (use empty string "" for unknown text fields, empty array [] for unknown lists):
{
  "firstName": "",
  "lastName": "",
  "email": "",
  "phone": "",
  "city": "",
  "state": "",
  "country": "",
  "zipCode": "",
  "linkedinUrl": "",
  "portfolioUrl": "",
  "yearsOfExperience": "",
  "currentJobTitle": "",
  "currentCompany": "",
  "highestDegree": "",
  "fieldOfStudy": "",
  "universityName": "",
  "graduationYear": "",
  "visaStatus": "",
  "requiresSponsorship": "",
  "workAuthorization": "yes",
  "willingToRelocate": "",
  "noticePeriod": "",
  "expectedSalary": "",
  "summary": "",
  "skills": [],
  "certifications": [],
  "workExperiences": [
    { "company": "", "title": "", "location": "", "startDate": "", "endDate": "", "description": "", "current": false }
  ],
  "educationHistory": [
    { "institution": "", "degree": "", "field": "", "graduationYear": "", "gpa": "" }
  ]
}

Important rules:
- firstName / lastName: Title Case only (e.g. "Harish", NOT "HARISH")
- phone: digits only, NO country code, NO +91, NO hyphens (e.g. "9550573580")
- yearsOfExperience: total years as a plain number string (e.g. "2")
- startDate / endDate: use "MM/YYYY" format. Convert month names: Jan→01 … Dec→12. Use "Present" for current endDate. Use "" if unknown.
- workExperiences[].location: city + state/country if mentioned (e.g. "Bangalore, India"). Use "" if not mentioned.
- graduationYear: 4-digit year string (e.g. "2026")
- willingToRelocate / requiresSponsorship: "yes", "no", or ""
- workAuthorization: "yes" always (assume legally authorized)
- summary: 2-3 sentence professional summary based on the resume
- workExperiences[].description: copy ALL bullet points VERBATIM, joined with newlines. Preserve "•" / "-" markers. Do NOT rephrase.
- Return ONLY the JSON object`;

const CANDIDATE_INFO_PROMPT = `You are parsing a candidate's job-application "input file" / marketing template.
Extract every field that's present. Use empty string "" for unknown text fields, empty array [] for unknown lists.
Return ONLY a valid JSON object — no markdown, no explanation.

JSON structure:
{
  "dateOfBirth": "",
  "panNumber": "",
  "aadharNumber": "",
  "driversLicenseNumber": "",
  "currentPay": "",
  "currentPayBonus": "",
  "expectedPayMin": "",
  "expectedPayMax": "",
  "jobProfile": "",
  "preferredLocation": "",
  "doNotApplyTo": [],
  "requiresSponsorship": "",
  "legallyAuthorizedToWork": "",
  "visaStatus": "",
  "willingToRelocate": "",
  "gender": "",
  "pronouns": "",
  "sexualOrientation": "",
  "disability": "",
  "veteranStatus": "",
  "race": "",
  "ethnicity": "",
  "hispanicOrLatino": "",
  "drugTestConsent": "",
  "backgroundCheckConsent": "",
  "is18OrOlder": "",
  "hasCriminalRecord": "",
  "convictedOfFelony": "",
  "relativesAtCompany": "",
  "previouslyEmployed": "",
  "workSchedule": "",
  "willingToWorkShifts": "",
  "willingToTravel": "",
  "noticePeriod": "",
  "howHeardAboutUs": "",
  "referrerName": ""
}

Be liberal with synonym matching — labels in the document may be phrased differently. Examples:
- "DOB" / "Date of Birth" / "Birthday" → dateOfBirth
- "PAN" / "PAN Card" / "Permanent Account Number" → panNumber
- "Aadhar" / "Aadhaar" / "UID" → aadharNumber
- "CTC" / "Current Salary" / "Present CTC" → currentPay
- "Expected CTC" / "Desired Salary" → expectedPayMax / expectedPayMin (split on "to"/"-")
- "Notice" / "Joining Date" / "Available from" → noticePeriod
- "Hispanic / Latino" → hispanicOrLatino
- "Authorized to work" / "Right to work" → legallyAuthorizedToWork
- "Need sponsorship" / "H1B required" → requiresSponsorship
- "Open to relocation" / "Willing to move" → willingToRelocate
- "Disability status" → disability
- "Veteran status" / "Military service" → veteranStatus
- "Felony" / "Convicted of crime" → convictedOfFelony
- "Family at company" / "Relatives at employer" → relativesAtCompany
- "How did you hear" / "Source" / "Referral source" → howHeardAboutUs

Important rules:
- IGNORE all passwords, login credentials. Never extract them.
- dateOfBirth: ISO format if possible (YYYY-MM-DD), else as written
- panNumber, aadharNumber: characters as written, no spaces
- currentPay, expectedPayMin, expectedPayMax: digits only (e.g. "1217700")
- doNotApplyTo: array of company names the candidate does NOT want to apply to
- All yes/no fields: lowercase "yes" or "no" or "" if unknown
- gender: "Male", "Female", "Non-binary", "Prefer not to answer", or ""
- disability: "yes", "no", "I prefer not to answer", or ""
- veteranStatus: "yes", "no", "I am not a protected veteran", "I prefer not to answer", or ""
- If a value is present in the document even loosely (e.g. paragraph form), extract it. Only leave a field empty if the document truly has no information for it.
- Return ONLY the JSON object`;

// ── Public API ─────────────────────────────────────────────────────────────
function parseJsonResponse<T>(json: unknown, label: string): T {
  const text = (json as { candidates?: { content?: { parts?: { text?: string }[] } }[] })
    .candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const cleaned = text.replace(/```json|```/g, "").trim();
  if (!cleaned) {
    console.warn(`[FillR][Gemini] ${label}: empty response text. Full body:`, json);
    throw new Error(`Gemini returned an empty response for ${label}.`);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    console.warn(`[FillR][Gemini] ${label}: JSON parse failed. Raw text:`, cleaned.slice(0, 500));
    throw new Error(`Gemini returned non-JSON for ${label}: ${String(err)}`);
  }
}

function logInput(label: string, mimeType: string, base64Len: number, precomputedText?: string) {
  const textLen = precomputedText?.length ?? 0;
  console.log(`[FillR][Gemini] ${label} input — mime: ${mimeType}, base64Len: ${base64Len}, precomputedTextLen: ${textLen}`);
  if (precomputedText) console.log(`[FillR][Gemini] ${label} text preview:`, precomputedText.slice(0, 400));
}

export async function parseResumeWithGemini(
  base64: string,
  mimeType: string,
  geminiKey: string,
  precomputedText?: string,
): Promise<Partial<UserProfile>> {
  if (!geminiKey) throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");
  logInput("resume", mimeType, base64.length, precomputedText);
  const parts = buildParts(base64, mimeType, RESUME_PROMPT, precomputedText);
  const res = await callGemini({
    contents: [{ parts }],
    generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: "application/json" },
  }, geminiKey);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    console.warn(`[FillR][Gemini] resume HTTP ${res.status}: ${bodyText.slice(0, 500)}`);
    throw new Error(`Gemini ${res.status}: ${bodyText.slice(0, 200)}`);
  }
  const parsed = parseJsonResponse<Partial<UserProfile>>(await res.json(), "resume");
  console.log("[FillR][Gemini] resume extracted keys:", Object.keys(parsed));
  return parsed;
}

export async function parseCandidateInfoWithGemini(
  base64: string,
  mimeType: string,
  geminiKey: string,
  precomputedText?: string,
): Promise<Partial<CandidateInfo>> {
  if (!geminiKey) throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");
  logInput("candidate-info", mimeType, base64.length, precomputedText);
  const parts = buildParts(base64, mimeType, CANDIDATE_INFO_PROMPT, precomputedText);
  const res = await callGemini({
    contents: [{ parts }],
    generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: "application/json" },
  }, geminiKey);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    console.warn(`[FillR][Gemini] candidate-info HTTP ${res.status}: ${bodyText.slice(0, 500)}`);
    throw new Error(`Gemini ${res.status}: ${bodyText.slice(0, 200)}`);
  }
  const parsed = parseJsonResponse<Partial<CandidateInfo>>(await res.json(), "candidate-info");
  const populated = Object.entries(parsed).filter(([, v]) =>
    Array.isArray(v) ? v.length > 0 : (typeof v === "string" ? v.trim().length > 0 : v != null)
  );
  console.log(`[FillR][Gemini] candidate-info populated ${populated.length} fields:`, populated.map(([k]) => k));
  return parsed;
}
