// ── Summary builders ────────────────────────────────────────────────────────
// Pretty-printed summaries of the AI-extracted profile / candidate info,
// shown in the upload-completed UI. Kept tiny on purpose — anything that
// touches structured-data extraction lives in src/shared/llm/gemini.ts.

import type { UserProfile, CandidateInfo } from "./types";

export function buildResumeSummary(p: Partial<UserProfile>): string {
  const lines: string[] = [];
  if (p.firstName || p.lastName) lines.push(`👤 ${[p.firstName, p.lastName].filter(Boolean).join(" ")}`);
  if (p.email)             lines.push(`📧 ${p.email}`);
  if (p.phone)             lines.push(`📱 ${p.phone}`);
  if (p.currentJobTitle)   lines.push(`💼 ${p.currentJobTitle}${p.currentCompany ? ` at ${p.currentCompany}` : ""}`);
  if (p.yearsOfExperience) lines.push(`⏳ ${p.yearsOfExperience} year(s) of experience`);
  if (p.highestDegree)     lines.push(`🎓 ${p.highestDegree}${p.fieldOfStudy ? ` in ${p.fieldOfStudy}` : ""}${p.universityName ? ` — ${p.universityName}` : ""}`);
  if (p.skills?.length)    lines.push(`🛠 Skills: ${p.skills.slice(0, 8).join(", ")}${p.skills.length > 8 ? " …" : ""}`);
  const exp = p.workExperiences?.length ?? 0;
  const edu = p.educationHistory?.length ?? 0;
  if (exp) lines.push(`📋 ${exp} work experience${exp > 1 ? "s" : ""} extracted`);
  if (edu) lines.push(`📚 ${edu} education entr${edu > 1 ? "ies" : "y"} extracted`);
  return lines.join("\n");
}

export function buildCandidateInfoSummary(c: Partial<CandidateInfo>): string {
  const lines: string[] = [];
  if (c.dateOfBirth)      lines.push(`🎂 DOB: ${c.dateOfBirth}`);
  if (c.panNumber)        lines.push(`🆔 PAN: ${c.panNumber}`);
  if (c.aadharNumber)     lines.push(`🪪 Aadhar: ${c.aadharNumber}`);
  if (c.currentPay)       lines.push(`💰 Current Pay: ${c.currentPay}`);
  if (c.expectedPayMin || c.expectedPayMax)
    lines.push(`🎯 Expected: ${c.expectedPayMin ?? ""}${c.expectedPayMax ? `–${c.expectedPayMax}` : ""}`);
  if (c.requiresSponsorship)        lines.push(`📄 Sponsorship: ${c.requiresSponsorship}`);
  if (c.legallyAuthorizedToWork)    lines.push(`✅ Authorized: ${c.legallyAuthorizedToWork}`);
  if (c.gender)           lines.push(`⚧ Gender: ${c.gender}`);
  if (c.disability)       lines.push(`♿ Disability: ${c.disability}`);
  if (c.veteranStatus)    lines.push(`🎖 Veteran: ${c.veteranStatus}`);
  if (c.noticePeriod)     lines.push(`⏳ Notice: ${c.noticePeriod}`);
  if (c.preferredLocation) lines.push(`📍 Preferred: ${c.preferredLocation}`);
  return lines.length ? lines.join("\n") : "No fields extracted.";
}
