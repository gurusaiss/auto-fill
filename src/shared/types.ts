// ── Resume-extracted structured data ─────────────────────────────────────────

export interface WorkExperience {
  company: string;
  title: string;
  location: string;     // "City, State, Country" — empty string if unknown
  startDate: string;
  endDate: string;      // "Present" if current
  description: string;
  current: boolean;
}

export interface EducationEntry {
  institution: string;
  degree: string;
  field: string;
  graduationYear: string;
  gpa: string;
}

// ── Application tracker ───────────────────────────────────────────────────────
// One entry per Auto-Fill click. Stored locally in chrome.storage.local.
// Never sent to any server — purely for the user's own reference.

export interface ApplicationEntry {
  id: string;
  timestamp: number;       // ms since epoch
  url: string;
  jobTitle: string;
  company: string;
  atsName: string;         // e.g. "Greenhouse", "Workday", "Lever"
  fieldsFilled: number;
  resumeUploaded: boolean;
}

// ── Custom answers ────────────────────────────────────────────────────────────
// User-defined keyword→answer pairs stored in the profile.
// When auto-fill encounters a field whose label contains the keyword, the stored
// answer is used immediately — no AI needed, no guessing. Highest priority.

export interface CustomAnswer {
  id: string;       // stable UUID for keying UI list items
  keyword: string;  // text to match in field label/placeholder (e.g. "disability status")
  value: string;    // answer to use (e.g. "I prefer not to answer")
}

// ── Candidate info ────────────────────────────────────────────────────────────
// Supplementary information not in the resume — EEO, demographics, behavioral
// consents, Indian identifiers (PAN/Aadhar), detailed pay, etc. Loaded from a
// separate "input file" PDF parsed once via Gemini, then used at fill-time
// without any further API calls. Auto-fill consults this AFTER customAnswers
// but BEFORE the resume profile heuristic.

export interface CandidateInfo {
  // Personal identifiers
  dateOfBirth?: string;
  panNumber?: string;
  aadharNumber?: string;
  driversLicenseNumber?: string;

  // Detailed compensation
  currentPay?: string;
  currentPayBonus?: string;
  expectedPayMin?: string;
  expectedPayMax?: string;

  // Marketing / job-search preferences
  jobProfile?: string;
  preferredLocation?: string;
  doNotApplyTo?: string[];

  // Work authorization (richer than UserProfile fields — yes/no for forms)
  requiresSponsorship?: string;
  legallyAuthorizedToWork?: string;
  visaStatus?: string;
  willingToRelocate?: string;

  // EEO demographics
  gender?: string;
  pronouns?: string;
  sexualOrientation?: string;
  disability?: string;
  veteranStatus?: string;
  race?: string;
  ethnicity?: string;
  hispanicOrLatino?: string;

  // Behavioral consents (yes/no)
  drugTestConsent?: string;
  backgroundCheckConsent?: string;
  is18OrOlder?: string;
  hasCriminalRecord?: string;
  convictedOfFelony?: string;
  relativesAtCompany?: string;
  previouslyEmployed?: string;

  // Schedule preferences
  workSchedule?: string;
  willingToWorkShifts?: string;
  willingToTravel?: string;
  noticePeriod?: string;

  // Source attribution
  howHeardAboutUs?: string;
  referrerName?: string;

  // User-defined custom Q&A pairs scoped to this info file
  customAnswers?: CustomAnswer[];
}

// ── Core profile ──────────────────────────────────────────────────────────────

export interface UserProfile {
  // Personal
  firstName: string;
  lastName: string;
  email: string;
  phone: string;

  // Location
  city: string;
  state: string;
  country: string;
  zipCode: string;

  // Online presence
  linkedinUrl: string;
  portfolioUrl: string;

  // Work
  yearsOfExperience: string;
  currentJobTitle: string;
  currentCompany: string;

  // Education (most recent / highest)
  highestDegree: string;
  fieldOfStudy: string;
  universityName: string;
  graduationYear: string;

  // Work authorization
  visaStatus: string;
  willingToRelocate: "yes" | "no" | "";
  requiresSponsorship: "yes" | "no" | "";
  workAuthorization: "yes" | "no" | "";   // legally authorized to work

  hasRelativesInCompany: "yes" | "no" | "";
  workSchedulePreference: string;   // e.g. "Full-time", "Day shift"

  // Availability
  noticePeriod: string;     // e.g. "Immediately", "2 weeks", "1 month"
  expectedSalary: string;   // e.g. "80000"

  // Text
  summary: string;

  // Rich resume data
  workExperiences: WorkExperience[];
  educationHistory: EducationEntry[];
  skills: string[];
  certifications: string[];

  // User-defined custom answers (highest priority during auto-fill)
  customAnswers?: CustomAnswer[];
}

export type ProfileKey = keyof UserProfile;

// ── Field detection ───────────────────────────────────────────────────────────

export interface DetectedField {
  id: string;
  element: HTMLElement;
  label: string;
  type: string;
  profileKey: ProfileKey | null;
  confidence: "high" | "low" | "unknown";
  value?: string;
  skipped?: boolean;
  skipReason?: string;
}

export interface FieldMapping {
  fieldId: string;
  profileKey: ProfileKey | null;
  value: string;
  skipped?: boolean;
  skipReason?: string;
  confidence?: number;   // 0.0–1.0
  reason?: string;
}

export interface SerializedField {
  id: string;
  label: string;
  type: string;
  tagName: string;
  placeholder: string;
  name: string;
  ariaLabel: string;
  options?: string[];
  isFileUpload?: boolean;
  groupName?: string;    // for radio button groups (shared name attr)
  role?: string;         // ARIA role — distinguishes plain text inputs from combobox/listbox
  ariaAutocomplete?: string;  // "list"/"both" = typeahead, otherwise = fixed-list dropdown
}

// ── Messages ──────────────────────────────────────────────────────────────────

export type MessageType =
  | "PING"
  | "TOGGLE_PANEL"
  | "DETECT_FIELDS"
  | "DETECT_FIELDS_IN_FRAME"
  | "CLASSIFY_FIELDS"
  | "FILL_FIELDS"
  | "GET_PROFILE"
  | "SAVE_PROFILE"
  | "GET_RESUME_FILE"
  | "SAVE_RESUME_FILE"
  | "GET_CANDIDATE_INFO"
  | "SAVE_CANDIDATE_INFO"
  | "GET_CANDIDATE_INFO_FILE"
  | "SAVE_CANDIDATE_INFO_FILE"
  | "PARSE_RESUME"
  | "PARSE_CANDIDATE_INFO"
  | "FETCH_ADMIN_QUESTIONS"
  | "GET_GEMINI_KEY"
  | "SAVE_GEMINI_KEY"
  | "CLEAR_ALL_DATA"
  | "GET_APPLICATION_LOG"
  | "LOG_APPLICATION"
  | "CLEAR_APPLICATION_LOG"
  | "CHAT_ASK_BOTH"
  | "CHAT_ASK_SINGLE"
  | "CHAT_CLEAR_CACHE"
  | "INJECT_FILE"
  | "RELOAD_EXTENSION"
  | "ERROR";

// ── Chat (Chat tab) ─────────────────────────────────────────────────────────
export interface ChatAskRequest {
  question: string;
  profile: UserProfile;
  jobDescription: string;
}
export interface ChatAskSingleRequest extends ChatAskRequest {
  style: "short" | "detailed";
  force?: boolean;
}
export interface ChatAnswerPayload {
  answer: string;
  confidence: number;
  sourcesUsed: string[];
  cached: boolean;
}
export interface ChatAskBothResponse {
  short?: ChatAnswerPayload;
  detailed?: ChatAnswerPayload;
  error?: string;
}
export interface ChatAskSingleResponse {
  answer?: ChatAnswerPayload;
  error?: string;
}

// ── AI parse requests / responses ────────────────────────────────────────────
export interface ParseResumeRequest {
  fileData: string;   // base64
  mimeType: string;
  fileName?: string;
  /** Pre-extracted plain text (used for DOCX, optional for PDF). */
  precomputedText?: string;
}
export interface ParseResumeResponse {
  profile: Partial<UserProfile>;
  summary: string;
  error?: string;
}
export interface ParseCandidateInfoRequest {
  fileData: string;
  mimeType: string;
  fileName?: string;
  precomputedText?: string;
}
export interface ParseCandidateInfoResponse {
  info: Partial<CandidateInfo>;
  summary: string;
  error?: string;
}

export interface Message {
  type: MessageType;
  payload?: unknown;
}

export interface ClassifyRequest {
  fields: SerializedField[];
  profile: UserProfile;
  candidateInfo?: CandidateInfo | null;
  /** Admin questions (from questions.json on GitHub) with the user's saved answer per keyword */
  adminAnswers?: { keyword: string; value: string }[];
}

export interface ClassifyResponse {
  mappings: FieldMapping[];
}

export interface FillRequest {
  mappings: FieldMapping[];
}

export interface FillResponse {
  filled: number;
  skipped: number;
}
