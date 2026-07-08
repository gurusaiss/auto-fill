import { extractFieldInfo } from "./heuristics";
import { fillFields, fillCustomDropdowns } from "./filler";
import type { SerializedField, UserProfile, FieldMapping } from "../shared/types";

export interface ExpandResult {
  clicked: number;
  filledIds: Set<string>;
}

interface Section {
  type: "experience" | "education" | "skill" | "certification" | "website" | "link";
  addBtn: HTMLElement;
  container: HTMLElement;
}

// ── Entry point ───────────────────────────────────────────────────────────────

export async function expandAndDetect(
  _existingIds: Set<string>,
  profile: UserProfile
): Promise<ExpandResult> {
  // Workday loads the new entry form ASYNCHRONOUSLY (600-1200ms) after the
  // Add click. Use a longer wait + active polling there.
  const onWorkday = (() => {
    try {
      const host = location.hostname.toLowerCase();
      return /myworkdayjobs\.com|myworkday\.com/.test(host)
        || !!document.querySelector('[data-automation-id^="wd-"]');
    } catch { return false; }
  })();
  const sections = findSections();
  const filledIds = new Set<string>();
  let totalClicked = 0;

  for (const section of sections) {
    const dataEntries = getDataEntries(section.type, profile);
    if (!dataEntries.length) continue;

    // ── Count existing groups AND figure out which already have data ─────
    // We DO NOT refill groups that already have user data — clicking Auto-Fill
    // multiple times shouldn't re-fill the same Tech Ops Associate / Amazon /
    // Chennai etc. that's already saved. Only fill groups that are empty.
    const existingGroups = getAllEntryGroups(section.container);
    const alreadyExpanded = existingGroups.length;
    let effectiveExpanded = alreadyExpanded;

    if (alreadyExpanded > 0) {
      // For each existing group, check if it's already filled with data.
      // If empty → fill it with the next unused data entry.
      // If filled → skip it (preserve user's data).
      let dataIdx = 0;
      for (const group of existingGroups) {
        if (dataIdx >= dataEntries.length) break;
        if (isGroupFilled(group)) continue;  // skip — already has user data
        const fields = getFieldsFromGroup(group);
        if (!fields.length) continue;
        await fillEntry(section.type, fields, dataEntries[dataIdx], profile, filledIds);
        totalClicked++;
        dataIdx++;
      }
      // We've consumed `dataIdx` entries by filling existing empty groups.
      // Treat the rest of existing groups as "already accounted for" so we
      // don't add new groups for them.
      effectiveExpanded = alreadyExpanded;
      // Adjust `toAdd` below to use remaining unfilled entries
      const toAdd = Math.max(0, dataEntries.length - dataIdx - (alreadyExpanded - dataIdx));
      // ↑ entries left after filling existing empties, MINUS any filled groups.
      // Simpler: if all existing groups were empty → toAdd = data - alreadyExpanded
      // If any were filled → user already has those entries, so don't re-add.
      const filledGroupCount = alreadyExpanded - dataIdx;  // how many were already filled
      const remainingEntries = Math.max(0, dataEntries.length - dataIdx - filledGroupCount);
      for (let i = 0; i < remainingEntries; i++) {
        const entryIndex = dataIdx + filledGroupCount + i;
        const beforeCount = countEntryGroups(section.container);
        section.addBtn.click();
        const maxWait = onWorkday ? 2500 : 800;
        const lastGroup = await waitForNewGroup(section.container, beforeCount, maxWait);
        if (!lastGroup) continue;
        if (onWorkday) await wait(300);
        const fields = getFieldsFromGroup(lastGroup);
        if (!fields.length) continue;
        await fillEntry(section.type, fields, dataEntries[entryIndex], profile, filledIds);
        totalClicked++;
      }
      // Avoid the legacy "first existing group" fallback below
      void toAdd;
      continue;
    }

    // ── Legacy path (no entry groups counted yet) ────────────────────────
    if (alreadyExpanded === 0) {
      const firstGroup = getFirstExistingGroup(section.container);
      if (firstGroup && dataEntries.length > 0) {
        if (isGroupFilled(firstGroup)) {
          // User already has data — don't refill, skip ahead by 1
          effectiveExpanded = 1;
        } else {
          effectiveExpanded = 1;
          const fields = getFieldsFromGroup(firstGroup);
          if (fields.length) {
            await fillEntry(section.type, fields, dataEntries[0], profile, filledIds);
            totalClicked++;
          }
        }
      }
    }

    const toAdd = Math.max(0, dataEntries.length - effectiveExpanded);
    for (let i = 0; i < toAdd; i++) {
      const entryIndex = effectiveExpanded + i;
      const beforeCount = countEntryGroups(section.container);
      section.addBtn.click();

      const maxWait = onWorkday ? 2500 : 800;
      const lastGroup = await waitForNewGroup(section.container, beforeCount, maxWait);
      if (!lastGroup) continue;

      if (onWorkday) await wait(300);

      const fields = getFieldsFromGroup(lastGroup);
      if (!fields.length) continue;

      await fillEntry(section.type, fields, dataEntries[entryIndex], profile, filledIds);
      totalClicked++;
    }
  }

  return { clicked: totalClicked, filledIds };
}

// ── Pattern-based fill for one entry (fast, no AI round-trip) ────────────────

async function fillEntry(
  sectionType: string,
  fields: SerializedField[],
  entryData: unknown,
  _profile: UserProfile,
  filledIds: Set<string>
): Promise<void> {
  const mappings = buildMappingsFallback(sectionType, fields, entryData);
  const valid = mappings.filter((m) => m.value);
  fillFields(valid);
  await fillCustomDropdowns(valid);
  valid.forEach((m) => filledIds.add(m.fieldId));
}

// ── Section discovery (cross-platform) ───────────────────────────────────────

const ADD_BTN_RE = /^(\+\s*)?(add|new)(\s|$)/i;

const SECTION_MAP: { pattern: RegExp; type: Section["type"] }[] = [
  // "experience" alone added for Ashby / SmartRecruiters which label the
  // section just "Experience" without a "Work" prefix. \b boundaries prevent
  // false-positives on "user experience", "experiences" etc.
  { pattern: /work[\s_-]?exp|employment|work[\s_-]?hist|professional[\s_-]?exp|\bexperience\b/i, type: "experience" },
  { pattern: /\beducation\b|academic|schooling|qualification/i,                                  type: "education" },
  { pattern: /\bskill/i,                                                                          type: "skill" },
  { pattern: /certif|licen[cs]|award/i,                                                           type: "certification" },
  { pattern: /\bwebsite|\bportfolio|\bsocial[\s_-]?link|online[\s_-]?profile|\burl\b|\blinks?\b/i, type: "website" },
];

const REMOVE_BTN_RE = /\b(delete|remove|clear)\b|^[×✕✗✖−]$|^-$/i;

function findSections(): Section[] {
  const results: Section[] = [];
  const seenContainers = new Set<HTMLElement>();

  const allBtns = Array.from(
    document.querySelectorAll<HTMLElement>('button, [role="button"], a[href="#"]')
  ).filter((b) => isVisible(b));

  for (const btn of allBtns) {
    const text = (btn.textContent ?? "").trim().replace(/\s+/g, " ");
    if (!ADD_BTN_RE.test(text) || text.length > 60) continue;

    const typeFromBtn = getSectionTypeFromText(text);
    const container = findSectionContainer(btn);
    if (!container || seenContainers.has(container)) continue;

    const type = typeFromBtn ?? getSectionType(container);
    if (!type) continue;

    seenContainers.add(container);
    results.push({ type, addBtn: btn, container });
  }

  return results;
}

function isVisible(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) < 0.1) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getSectionTypeFromText(text: string): Section["type"] | null {
  for (const { pattern, type } of SECTION_MAP) {
    if (pattern.test(text)) return type;
  }
  return null;
}

function findSectionContainer(btn: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = btn.parentElement;
  for (let i = 0; i < 20; i++) {
    if (!node || node === document.body) break;
    const hasHeading = !!node.querySelector("h1,h2,h3,h4,h5,h6,legend,[role='heading']");
    const ariaLabel = node.getAttribute("aria-label") ?? node.getAttribute("data-section") ?? "";
    const hasAriaSection = SECTION_MAP.some(({ pattern }) => pattern.test(ariaLabel));
    if (hasHeading || hasAriaSection) return node;
    node = node.parentElement;
  }
  let fallback: HTMLElement | null = btn;
  for (let i = 0; i < 5; i++) fallback = fallback?.parentElement ?? null;
  return fallback ?? btn.parentElement;
}

function getSectionType(el: HTMLElement): Section["type"] | null {
  const headings = Array.from(
    el.querySelectorAll("h1,h2,h3,h4,h5,h6,legend,[role='heading'],[aria-label]")
  );
  const headingText = headings.map((h) => h.getAttribute("aria-label") ?? h.textContent ?? "").join(" ");
  for (const { pattern, type } of SECTION_MAP) {
    if (pattern.test(headingText)) return type;
  }
  const shallow = shallowText(el);
  for (const { pattern, type } of SECTION_MAP) {
    if (pattern.test(shallow)) return type;
  }
  return null;
}

function shallowText(el: HTMLElement): string {
  const parts: string[] = [];
  for (const child of Array.from(el.children).slice(0, 20)) {
    const t = (child as HTMLElement).innerText?.trim();
    if (t && t.length < 100) parts.push(t);
  }
  return parts.join(" ");
}

// ── Remove button helpers ────────────────────────────────────────────────────

function matchesRemoveBtn(el: HTMLElement): boolean {
  return (
    REMOVE_BTN_RE.test(el.textContent?.trim() ?? "") ||
    REMOVE_BTN_RE.test(el.getAttribute("aria-label") ?? "")
  );
}

// Check direct children AND one level deeper (covers buttons wrapped in divs)
function hasShallowRemoveButton(el: HTMLElement): boolean {
  for (const child of Array.from(el.children) as HTMLElement[]) {
    if (matchesRemoveBtn(child)) return true;
    for (const grandchild of Array.from(child.children) as HTMLElement[]) {
      if (matchesRemoveBtn(grandchild as HTMLElement)) return true;
    }
  }
  return false;
}

// ── Active polling for newly-added group ─────────────────────────────────────
// Workday loads the new entry form via async render. Polls every 100ms until
// the group count exceeds the snapshot or timeout fires.
async function waitForNewGroup(
  container: HTMLElement,
  beforeCount: number,
  maxMs: number
): Promise<HTMLElement | null> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const currentCount = countEntryGroups(container);
    if (currentCount > beforeCount) {
      const last = getLastEntryGroup(container);
      if (last) return last;
    }
    await wait(100);
  }
  // Final attempt — count may not have increased but a group might exist anyway
  // (Workday sometimes pre-renders a single empty group on Add)
  return getLastEntryGroup(container);
}

// ── Last entry group (newly added after clicking Add) ─────────────────────────

function getLastEntryGroup(container: HTMLElement): HTMLElement | null {
  const allEls = Array.from(container.querySelectorAll("*")) as HTMLElement[];
  const groups: HTMLElement[] = [];

  for (const el of allEls) {
    if (!hasShallowRemoveButton(el)) continue;

    const hasInputs = !!el.querySelector(
      'input:not([type="hidden"]):not([type="submit"]):not([type="file"]), select, textarea, [contenteditable="true"], [role="combobox"]'
    );
    if (hasInputs) groups.push(el);
  }

  // De-duplicate nested groups — keep the outermost one at each entry level
  const deduped: HTMLElement[] = [];
  for (const g of groups) {
    if (!deduped.some((d) => d.contains(g))) deduped.push(g);
  }

  return deduped.length ? deduped[deduped.length - 1] : null;
}

// ── First existing entry (no remove button yet — common on Workday) ───────────

// Return ALL entry groups (each one wraps a single experience/education entry).
// Same heuristic as countEntryGroups but returns the actual elements so we
// can inspect/fill each individually.
function getAllEntryGroups(container: HTMLElement): HTMLElement[] {
  const allEls = Array.from(container.querySelectorAll("*")) as HTMLElement[];
  const groups: HTMLElement[] = [];
  for (const el of allEls) {
    if (!hasShallowRemoveButton(el)) continue;
    const hasInputs = !!el.querySelector(
      'input:not([type="hidden"]):not([type="submit"]):not([type="file"]), select, textarea'
    );
    if (hasInputs) groups.push(el);
  }
  return groups.filter((g) => !groups.some((o) => o !== g && o.contains(g)));
}

// Decide whether an entry group already has data the user typed.
// True if any of the "primary" inputs (text/select with substantial content)
// has a non-empty value. We're conservative: any text content of 2+ chars in
// a primary field counts as "filled" so we never wipe real user data.
function isGroupFilled(group: HTMLElement): boolean {
  const inputs = Array.from(group.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    'input:not([type="hidden"]):not([type="submit"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]), select, textarea'
  ));
  for (const inp of inputs) {
    if (!inp || inp.disabled) continue;
    const v = (inp.value ?? "").trim();
    // Ignore placeholder-like values that some date pickers leave behind
    if (v.length >= 2 && !/^MM[\s/-]?YYYY$/i.test(v) && !/^DD[\s/-]?MM[\s/-]?YYYY$/i.test(v)) {
      return true;
    }
  }
  // Also consider custom-dropdown trigger text — Workday's selects render
  // their value as visible text inside the trigger button, not in any input.
  const triggers = Array.from(group.querySelectorAll<HTMLElement>('[role="combobox"], [aria-haspopup="listbox"], button[aria-expanded]'));
  for (const t of triggers) {
    const txt = (t.textContent ?? "").trim();
    if (txt.length >= 2 && !/^(select|choose|--+|none)/i.test(txt)) return true;
  }
  return false;
}

function getFirstExistingGroup(container: HTMLElement): HTMLElement | null {
  // Find the shallowest element with at least 2 form fields — that's the pre-existing entry
  const allEls = Array.from(container.querySelectorAll("*")) as HTMLElement[];
  for (const el of allEls) {
    const inputs = el.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([type="submit"]):not([type="file"]), select, textarea'
    );
    if (inputs.length >= 2 && isVisible(el)) return el;
  }
  return null;
}

// ── Extract fields from a specific entry group ────────────────────────────────

function getFieldsFromGroup(group: HTMLElement): SerializedField[] {
  // Include combobox/custom-dropdown elements in addition to native inputs
  const inputs = group.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]):not([type="submit"]):not([type="file"]), select, textarea, [role="combobox"], [aria-haspopup="listbox"]'
  );
  const result: SerializedField[] = [];

  for (const inp of inputs) {
    // Always overwrite ID — ATS platforms reuse the same IDs across repeated
    // entry groups, so getElementById would otherwise always resolve to group 1.
    inp.id = `galaxy-dyn-${Math.random().toString(36).slice(2, 8)}`;
    const info = extractFieldInfo(inp);
    if (info) result.push(info);
  }
  return result;
}

// ── Count existing entries (using unique entry containers, not raw buttons) ───

function countEntryGroups(container: HTMLElement): number {
  const allEls = Array.from(container.querySelectorAll("*")) as HTMLElement[];
  const groups: HTMLElement[] = [];

  for (const el of allEls) {
    if (!hasShallowRemoveButton(el)) continue;
    const hasInputs = !!el.querySelector(
      'input:not([type="hidden"]):not([type="submit"]):not([type="file"]), select, textarea'
    );
    if (hasInputs) groups.push(el);
  }

  // Count unique top-level groups (ignore nested duplicates)
  const deduped = groups.filter((g) => !groups.some((other) => other !== g && other.contains(g)));
  return deduped.length;
}

// ── Fallback pattern fill ─────────────────────────────────────────────────────

function buildMappingsFallback(type: string, fields: SerializedField[], entry: unknown): FieldMapping[] {
  return fields.map((f) => {
    let value = "";
    const h = [f.label, f.placeholder, f.name, f.ariaLabel].join(" ").toLowerCase();

    if (type === "experience") {
      const exp = entry as UserProfile["workExperiences"][number];
      // description checked FIRST — "Role Description" contains "role" which would
      // otherwise match the title pattern below and fill with job title instead.
      if (/description|responsibilit|duties|summary|detail|achiev/i.test(h))       value = exp.description ?? "";
      else if (/company|employer|organization|org\b/i.test(h))                      value = exp.company ?? "";
      else if (/job[\s_-]?title|position|designation/i.test(h))                     value = exp.title ?? "";
      else if (/\brole\b/i.test(h))                                                  value = exp.title ?? "";
      else if (/city|location/i.test(h))                                             value = exp.location ?? "";
      else if (/current.*work|currently[\s_-]?work|present[\s_-]?role|i[\s_-]+still|still[\s_-]+work/i.test(h))
        value = exp.current ? "true" : "false";
      else {
        // ── Date matching with split-input awareness ───────────────────────────
        // Workday breaks date fields into two separate inputs: Month (maxlength=2)
        // and Year (maxlength=4). Each carries the parent "From"/"To" context plus
        // its own "Month"/"Year" label or aria-label. We must put only the MM
        // part in month inputs and only the YYYY part in year inputs; sending
        // the whole "06/2023" string makes Workday reject the value.
        const isStart = /start[\s_-]?date|from[\s_-]?date|fromdate|startdate|\bfrom\b|start[\s_-]?month|start[\s_-]?year/i.test(h);
        const isEnd   = /end[\s_-]?date|to[\s_-]?date|todate|enddate|\bto\b|through|end[\s_-]?month|end[\s_-]?year/i.test(h);

        if (isStart || isEnd) {
          const norm = isStart
            ? normalizeDate(exp.startDate)
            : (exp.current ? "Present" : normalizeDate(exp.endDate));
          // norm is "MM/YYYY" or "Present" or "" — extract parts
          const [mm, yyyy] = norm.includes("/") ? norm.split("/") : [norm, ""];

          // Sub-input detection: data-automation-id often contains
          // "dateSectionMonth-input" / "dateSectionYear-input" or aria-label
          // is "Month" / "Year" or placeholder is "MM" / "YYYY".
          const isMonthOnly = /\bmonth\b|datesectionmonth|^mm$|\bmm[\s_-]/i.test(h);
          const isYearOnly  = /\byear\b|datesectionyear|^yyyy$|\byyyy[\s_-]|\byyyy$/i.test(h);

          if (isMonthOnly)      value = mm;
          else if (isYearOnly)  value = yyyy;
          else                  value = norm;  // single MM/YYYY input (Greenhouse style)
        }
      }
    } else if (type === "education") {
      const edu = entry as UserProfile["educationHistory"][number];
      if (/school|university|college|institution/i.test(h))   value = edu.institution ?? "";
      else if (/\bdegree\b|qualification/i.test(h))           value = edu.degree ?? "";
      else if (/field|major|study|specializ/i.test(h))        value = edu.field ?? "";
      else if (/end|to\b|graduation|expected|year/i.test(h))  value = edu.graduationYear ?? "";
      else if (/gpa|cgpa|grade|result|score/i.test(h))        value = edu.gpa ?? "";
    } else if (type === "skill") {
      const skills = entry as string[];
      if (/skill|competenc|expertise/i.test(h))   value = skills.join(", ");
      else if (/level|proficien|rating/i.test(h)) value = "Intermediate";
    } else if (type === "certification") {
      const certs = entry as string[];
      if (/cert|licen|award|qualification/i.test(h)) value = certs.join(", ");
    } else if (type === "website" || type === "link") {
      const url = entry as string;
      const isLinkedIn = /linkedin/i.test(url);
      const isGitHub   = /github/i.test(url);
      if (/url|link|address|href|website|portfolio/i.test(h))        value = url;
      else if (/type|label|platform|category|network|name/i.test(h)) {
        if (isLinkedIn)      value = "LinkedIn";
        else if (isGitHub)   value = "GitHub";
        else                 value = "Portfolio";
      }
    }

    return { fieldId: f.id, profileKey: null, value, skipped: !value };
  });
}

// ── Profile data helpers ──────────────────────────────────────────────────────

function getDataEntries(type: Section["type"], profile: UserProfile): unknown[] {
  if (type === "experience")    return (profile.workExperiences ?? []).filter(isRealExperience);
  if (type === "education")     return (profile.educationHistory ?? []).filter(isHigherEducation);
  if (type === "skill")         return profile.skills?.length ? [profile.skills] : [];
  if (type === "certification") return profile.certifications?.length ? [profile.certifications] : [];
  if (type === "website" || type === "link") {
    const urls: string[] = [];
    if (profile.linkedinUrl)  urls.push(profile.linkedinUrl);
    if (profile.portfolioUrl) urls.push(profile.portfolioUrl);
    return urls;
  }
  return [];
}

function isRealExperience(w: UserProfile["workExperiences"][number]): boolean {
  return !!(w.company || w.title);
}

function isHigherEducation(e: UserProfile["educationHistory"][number]): boolean {
  const degree = (e.degree ?? "").trim();
  const combined = `${degree} ${e.institution ?? ""} ${e.field ?? ""}`.toLowerCase();

  // Clearly secondary-level patterns (only when it IS the degree, not part of a field name)
  if (/\b(10th|12th|ssc|hsc|matricul|plus[\s-]?two)\b/i.test(combined)) return false;
  // "High School Diploma", "High School Certificate" but NOT "Master's in Secondary Education"
  if (/^(high[\s-]?school|secondary[\s-]?school)\b/i.test(degree.toLowerCase())) return false;

  return !!(e.degree || e.field || e.institution);
}

// ── Date normalization ────────────────────────────────────────────────────────
// Converts any common date format → MM/YYYY for ATS text fields.

export function normalizeDate(d: string | null | undefined): string {
  if (!d || d === "null") return "";
  const s = d.trim();
  if (s.toLowerCase() === "present") return "Present";

  // Already MM/YYYY
  if (/^\d{2}\/\d{4}$/.test(s)) return s;
  // M/YYYY (single digit month)
  if (/^\d{1}\/\d{4}$/.test(s)) return `0${s}`;
  // YYYY only
  if (/^\d{4}$/.test(s)) return `01/${s}`;
  // YYYY-MM or YYYY-MM-DD (ISO)
  const iso = s.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[2]}/${iso[1]}`;
  // "Month YYYY" or "Month, YYYY"
  const MONTHS: Record<string, string> = {
    jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",
    jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12",
  };
  const monthYear = s.match(/([a-zA-Z]+)[,\s]+(\d{4})/);
  if (monthYear) {
    const m = MONTHS[monthYear[1].toLowerCase().slice(0, 3)];
    if (m) return `${m}/${monthYear[2]}`;
  }
  // Fallback: extract any 4-digit year
  const y = s.match(/\d{4}/)?.[0];
  if (y) return `01/${y}`;
  return s;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
