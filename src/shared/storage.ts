import type { UserProfile, CandidateInfo, ApplicationEntry } from "./types";

const PROFILE_KEY = "galaxy_profile";
const RESUME_FILE_KEY = "galaxy_resume_file";
const CANDIDATE_INFO_KEY = "galaxy_candidate_info";
const CANDIDATE_INFO_FILE_KEY = "galaxy_candidate_info_file";

export interface StoredResumeFile {
  base64: string;
  fileName: string;
  mimeType: string;
}

export async function loadResumeFile(): Promise<StoredResumeFile | null> {
  const result = await chrome.storage.local.get(RESUME_FILE_KEY);
  return result[RESUME_FILE_KEY] ?? null;
}

export async function saveResumeFile(data: StoredResumeFile): Promise<void> {
  await chrome.storage.local.set({ [RESUME_FILE_KEY]: data });
}

export async function loadCandidateInfo(): Promise<CandidateInfo | null> {
  const result = await chrome.storage.local.get(CANDIDATE_INFO_KEY);
  return result[CANDIDATE_INFO_KEY] ?? null;
}

export async function saveCandidateInfo(info: CandidateInfo): Promise<void> {
  await chrome.storage.local.set({ [CANDIDATE_INFO_KEY]: info });
}

export async function loadCandidateInfoFile(): Promise<StoredResumeFile | null> {
  const result = await chrome.storage.local.get(CANDIDATE_INFO_FILE_KEY);
  return result[CANDIDATE_INFO_FILE_KEY] ?? null;
}

export async function saveCandidateInfoFile(data: StoredResumeFile): Promise<void> {
  await chrome.storage.local.set({ [CANDIDATE_INFO_FILE_KEY]: data });
}

export const defaultProfile: UserProfile = {
  firstName: "", lastName: "", email: "", phone: "",
  city: "", state: "", country: "", zipCode: "",
  linkedinUrl: "", portfolioUrl: "",
  yearsOfExperience: "", currentJobTitle: "", currentCompany: "",
  highestDegree: "", fieldOfStudy: "", universityName: "", graduationYear: "",
  visaStatus: "", willingToRelocate: "", requiresSponsorship: "", workAuthorization: "yes",
  hasRelativesInCompany: "no", workSchedulePreference: "Full-time",
  noticePeriod: "", expectedSalary: "", summary: "",
  workExperiences: [], educationHistory: [], skills: [], certifications: [],
};

export async function loadProfile(): Promise<UserProfile> {
  const result = await chrome.storage.local.get(PROFILE_KEY);
  return { ...defaultProfile, ...(result[PROFILE_KEY] ?? {}) };
}

export async function saveProfile(profile: UserProfile): Promise<void> {
  await chrome.storage.local.set({ [PROFILE_KEY]: profile });
}

// ── Gemini API key (BYOK — never sent to any server except Google) ────────────
const GEMINI_API_KEY_STORAGE = "fillr_gemini_key";

export async function loadGeminiKey(): Promise<string> {
  const result = await chrome.storage.local.get(GEMINI_API_KEY_STORAGE);
  return (result[GEMINI_API_KEY_STORAGE] as string) ?? "";
}

export async function saveGeminiKey(key: string): Promise<void> {
  const trimmed = key.trim();
  if (trimmed) {
    await chrome.storage.local.set({ [GEMINI_API_KEY_STORAGE]: trimmed });
  } else {
    await chrome.storage.local.remove(GEMINI_API_KEY_STORAGE);
  }
}

// ── Nuclear wipe — removes ALL extension data from this device ────────────────
export async function clearAllData(): Promise<void> {
  await chrome.storage.local.clear();
}

// ── Application tracker ───────────────────────────────────────────────────────
// Stores a local log of every auto-fill click. Max 200 entries (oldest dropped).
// All data stays on-device — never synced or sent anywhere.

const APPLICATION_LOG_KEY = "fillr_application_log";

export async function loadApplicationLog(): Promise<ApplicationEntry[]> {
  const result = await chrome.storage.local.get(APPLICATION_LOG_KEY);
  return (result[APPLICATION_LOG_KEY] as ApplicationEntry[]) ?? [];
}

export async function addApplication(entry: ApplicationEntry): Promise<void> {
  const log = await loadApplicationLog();
  log.unshift(entry);
  await chrome.storage.local.set({ [APPLICATION_LOG_KEY]: log.slice(0, 200) });
}

export async function clearApplicationLog(): Promise<void> {
  await chrome.storage.local.remove(APPLICATION_LOG_KEY);
}
