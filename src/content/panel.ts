import { detectFields } from "./detector";
import { fillFields, fillCustomDropdowns, uploadResumeToForm, isWorkday } from "./filler";
import { expandAndDetect } from "./dynamic-sections";
import { discoverDropdownOptions } from "./option-discovery";
import { extractTextFromFile, DOCX_MIME } from "../shared/parsers/extractText";
import {
  getAdminQuestions, loadAdminAnswers, saveAdminAnswers,
  type AdminQuestion,
} from "../shared/adminQuestions";
import type {
  UserProfile, FieldMapping, CustomAnswer, CandidateInfo,
  WorkExperience, EducationEntry, ApplicationEntry,
  ParseResumeResponse, ParseCandidateInfoResponse,
  ChatAskSingleResponse, ChatAnswerPayload,
} from "../shared/types";
import type { StoredResumeFile } from "../shared/storage";

// IMPORTANT: do NOT import `defaultProfile` (a runtime value) from
// `shared/storage.ts`. That file is also imported by the service worker;
// any runtime symbol shared between the two bundles makes Vite emit a
// chunk and inject a top-level `import` into `content/index.js`. Content
// scripts run as CLASSIC scripts and crash with
// `SyntaxError: Cannot use import statement outside a module` on every
// page load. Keep this defaultProfile local. If you add a field, mirror
// it in `shared/storage.ts`'s defaultProfile too.
const defaultProfile: UserProfile = {
  firstName: "", lastName: "", email: "", phone: "",
  city: "", state: "", country: "", zipCode: "",
  linkedinUrl: "", portfolioUrl: "",
  yearsOfExperience: "", currentJobTitle: "", currentCompany: "",
  highestDegree: "", fieldOfStudy: "", universityName: "", graduationYear: "",
  visaStatus: "", willingToRelocate: "", requiresSponsorship: "", workAuthorization: "yes",
  hasRelativesInCompany: "", workSchedulePreference: "Full-time",
  noticePeriod: "", expectedSalary: "", summary: "",
  workExperiences: [], educationHistory: [], skills: [], certifications: [],
  customAnswers: [],
};

// ── Theme ─────────────────────────────────────────────────────────────────────
const T = {
  bg:           "#ffffff",
  headerBg:     "#f8fafc",
  border:       "#e2e8f0",
  primary:      "#2563eb",
  primaryHover: "#1d4ed8",
  primaryLight: "#eff6ff",
  text:         "#1e293b",
  textMuted:    "#64748b",
  inputBg:      "#f8fafc",
  inputBorder:  "#cbd5e1",
  successBg:    "#f0fdf4",
  successText:  "#15803d",
  successBadge: "#16a34a",
  warnBg:       "#fff7ed",
  warnText:     "#c2410c",
  warnBadge:    "#ea580c",
  sectionBg:    "#f1f5f9",
  tagBg:        "#dbeafe",
  tagText:      "#1d4ed8",
};

const HOST_ID = "galaxy-auto-filler-host";

// Each fresh load of this content script gets a unique run-id stamped onto
// the panel host. When the extension is reloaded the page keeps the OLD
// host DOM but its event handlers are orphaned. togglePanel() detects a
// run-id mismatch and rebuilds with the new code so the UI works again
// without the user reloading the page.
const SCRIPT_RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function togglePanel() {
  const existing = document.getElementById(HOST_ID) as HTMLElement | null;
  if (existing) {
    const ownedByThisScript = existing.dataset.galaxyRunId === SCRIPT_RUN_ID;
    if (ownedByThisScript) {
      // Normal toggle — same content-script instance built this panel
      existing.style.display = existing.style.display === "none" ? "block" : "none";
      return;
    }
    // Stale panel from a previous content-script run (extension was reloaded).
    // Remove it cleanly and let buildPanel mount a fresh one.
    existing.remove();
  }
  buildPanel();
}

// ── Build ─────────────────────────────────────────────────────────────────────

function buildPanel() {
  const host = document.createElement("div");
  host.id = HOST_ID;
  // Stamp this content-script instance's run-id so togglePanel can detect
  // an orphaned panel left over from an older extension version.
  host.dataset.galaxyRunId = SCRIPT_RUN_ID;
  css(host, {
    position: "fixed", top: "72px", right: "24px", zIndex: "2147483647",
    width: "370px", fontFamily: "system-ui,-apple-system,sans-serif",
    fontSize: "13px", color: T.text, background: T.bg,
    border: `1px solid ${T.border}`, borderRadius: "12px",
    boxShadow: "0 4px 24px rgba(0,0,0,0.12)", overflow: "hidden",
    display: "flex", flexDirection: "column", maxHeight: "600px",
  });
  document.documentElement.appendChild(host);

  // Header
  const header = el("div");
  css(header, {
    display: "flex", alignItems: "center", gap: "8px",
    padding: "10px 14px", background: T.headerBg,
    borderBottom: `1px solid ${T.border}`, cursor: "grab",
    userSelect: "none", flexShrink: "0",
  });
  const logo = el("div");
  css(logo, { width: "20px", height: "20px", borderRadius: "5px", background: "linear-gradient(135deg,#2563eb,#60a5fa)", flexShrink: "0" });

  // Title + signed-in-as block. The chrome.identity.getProfileUserInfo call
  // returns the email of whichever Chrome profile the user has the browser
  // window in. Permission "identity" + "identity.email" must be declared in
  // the manifest. Fails silently in guest / not-signed-in profiles.
  const titleBlock = el("div");
  css(titleBlock, { flex: "1", display: "flex", flexDirection: "column", lineHeight: "1.15", minWidth: "0" });

  const titleEl = el("span"); titleEl.textContent = "FillR";
  css(titleEl, { fontWeight: "700", fontSize: "14px", color: T.primary });

  const taglineEl = el("span");
  taglineEl.textContent = "🔒 Your data stays on your device";
  css(taglineEl, {
    fontSize: "9px", color: "#15803d", marginTop: "1px",
    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    fontWeight: "600",
  });
  titleBlock.append(titleEl, taglineEl);
  const closeBtn = el("button") as HTMLButtonElement;
  closeBtn.textContent = "✕";
  css(closeBtn, { background: T.primaryLight, border: "none", color: T.primary, fontSize: "13px", fontWeight: "700", width: "26px", height: "26px", borderRadius: "50%", cursor: "pointer", flexShrink: "0" });
  closeBtn.onmouseenter = () => { closeBtn.style.background = T.primary; closeBtn.style.color = "#fff"; };
  closeBtn.onmouseleave = () => { closeBtn.style.background = T.primaryLight; closeBtn.style.color = T.primary; };
  closeBtn.onclick = (e) => { e.stopPropagation(); host.style.display = "none"; };

  // ── Refresh button ──────────────────────────────────────────────────
  // Asks the service worker to reload the entire extension. After reload
  // the current content script is orphaned; when the user clicks the
  // extension icon again, the service worker auto-reinjects the new bundle
  // (see service-worker.ts → chrome.action.onClicked handler). This replaces
  // navigating to chrome://extensions to reload manually.
  const refreshBtn = el("button") as HTMLButtonElement;
  refreshBtn.textContent = "🔄";
  refreshBtn.title = "Refresh extension (reloads code + data)";
  css(refreshBtn, {
    background: T.primaryLight, border: "none", color: T.primary,
    fontSize: "12px", width: "26px", height: "26px", borderRadius: "50%",
    cursor: "pointer", flexShrink: "0",
  });
  refreshBtn.onmouseenter = () => { refreshBtn.style.background = T.primary; refreshBtn.style.color = "#fff"; };
  refreshBtn.onmouseleave = () => { refreshBtn.style.background = T.primaryLight; refreshBtn.style.color = T.primary; };
  refreshBtn.onclick = async (e) => {
    e.stopPropagation();
    if (refreshBtn.disabled) return;
    refreshBtn.disabled = true;
    const original = refreshBtn.textContent;
    refreshBtn.textContent = "⏳";
    try {
      // Tell the service worker to reload the extension. The reload kills
      // this content script, so we won't get a response — that's expected.
      // Fire-and-forget with a short timeout.
      await Promise.race([
        chrome.runtime.sendMessage({ type: "RELOAD_EXTENSION" }).catch(() => null),
        new Promise((r) => setTimeout(r, 300)),
      ]);
    } catch { /* ignore — extension is reloading anyway */ }
    // Visual feedback before the content script gets orphaned. The panel
    // stays on screen but its event handlers will stop working after the
    // extension reloads — the user clicks the icon again to get a fresh one.
    refreshBtn.textContent = "✓";
    setTimeout(() => { refreshBtn.textContent = original; refreshBtn.disabled = false; }, 1500);
  };

  header.append(logo, titleBlock, refreshBtn, closeBtn);
  host.appendChild(header);

  // Drag
  let dragging = false, sx = 0, sy = 0, ol = 0, ot = 0;
  const onMouseMove = (e: MouseEvent) => {
    if (!dragging) return;
    host.style.left = `${ol + e.clientX - sx}px`; host.style.top = `${ot + e.clientY - sy}px`; host.style.right = "auto";
  };
  const onMouseUp = () => { if (dragging) { dragging = false; header.style.cursor = "grab"; } };
  header.addEventListener("mousedown", (e) => {
    if (e.target === closeBtn) return;
    dragging = true; header.style.cursor = "grabbing";
    sx = e.clientX; sy = e.clientY; ol = host.offsetLeft; ot = host.offsetTop; e.preventDefault();
  });
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
  new MutationObserver((_, obs) => {
    if (!document.contains(host)) {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      // Stop polling for admin question updates — panel is gone
      if (typeof adminPollId === "number") window.clearInterval(adminPollId);
      obs.disconnect();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Tabs
  const tabBar = el("div");
  css(tabBar, { display: "flex", borderBottom: `1px solid ${T.border}`, flexShrink: "0", background: T.bg });
  const btnFill     = tabBtn("⚡ Fill", true);
  const btnChat     = tabBtn("💬 Chat", false);
  const btnProfile  = tabBtn("Profile", false);
  const btnTracker  = tabBtn("📋", false);
  const btnSettings = tabBtn("⚙️", false);
  tabBar.append(btnFill, btnChat, btnProfile, btnTracker, btnSettings);
  host.appendChild(tabBar);

  const body = el("div");
  // `overflowY: "scroll"` (not "auto") reserves the scrollbar track even
  // when content fits, so the user always sees a clear scroll affordance
  // when there IS overflow — no surprise hidden content. We also tag the
  // body so the per-host stylesheet below can paint a visible thumb on
  // Chrome's normally-hidden overlay scrollbar.
  body.setAttribute("data-galaxy-scroll", "1");
  css(body, { padding: "14px", overflowY: "scroll", flex: "1", background: T.bg });
  host.appendChild(body);

  // Scoped stylesheet so the panel's scrollable surfaces show a visible
  // thumb on Chrome / Edge (their default overlay scrollbar auto-hides
  // and is easy to miss on a 600 px-tall panel like ours). The selectors
  // are anchored to data-galaxy-scroll so we never affect the host page.
  const scrollStyle = document.createElement("style");
  scrollStyle.textContent = `
    [data-galaxy-scroll]::-webkit-scrollbar { width: 10px; }
    [data-galaxy-scroll]::-webkit-scrollbar-track { background: ${T.bg}; border-left: 1px solid ${T.border}; }
    [data-galaxy-scroll]::-webkit-scrollbar-thumb { background: ${T.inputBorder}; border-radius: 5px; border: 2px solid ${T.bg}; }
    [data-galaxy-scroll]::-webkit-scrollbar-thumb:hover { background: ${T.textMuted}; }
    [data-galaxy-scroll] { scrollbar-width: thin; scrollbar-color: ${T.inputBorder} ${T.bg}; }
  `;
  host.appendChild(scrollStyle);

  // Build FOUR persistent containers — one per tab — and toggle visibility.
  // We never destroy/recreate them, so an in-flight Auto-Fill keeps running
  // when the user switches tabs, and the results card stays populated until
  // the page is reloaded.
  const fillBody     = el("div");
  const chatBody     = el("div");
  const profileBody  = el("div");
  const trackerBody  = el("div");
  const settingsBody = el("div");
  body.append(fillBody, chatBody, profileBody, trackerBody, settingsBody);

  let activeTab: "fill" | "chat" | "profile" | "tracker" | "settings" = "fill";
  let profile: UserProfile = { ...defaultProfile };
  let candidateInfo: CandidateInfo = { customAnswers: [] };
  let adminQuestions: AdminQuestion[] = [];
  let adminAnswers: Record<string, string> = {};
  let fillBuilt = false, chatBuilt = false, profileBuilt = false, trackerBuilt = false, settingsBuilt = false;

  chrome.runtime.sendMessage({ type: "GET_PROFILE" }, (res: UserProfile) => {
    if (res) profile = { ...defaultProfile, ...res };
    showTab(activeTab);
  });

  chrome.runtime.sendMessage({ type: "GET_CANDIDATE_INFO" }, (res: CandidateInfo | null) => {
    if (res) candidateInfo = { customAnswers: [], ...res };
  });

  // Becomes true the first time we detect this content script has been
  // orphaned (extension was reloaded). Prevents chrome.runtime error spam.
  let contextDead = false;

  // Load bundled admin questions + user's saved answers once on panel open.
  // No live-fetch polling — questions are bundled with the extension.
  const adminPollId: number | undefined = undefined;
  Promise.all([getAdminQuestions(), loadAdminAnswers()]).then(([qs, ans]) => {
    adminQuestions = qs;
    adminAnswers   = ans;
    if (profileBuilt) renderProfile();
  }).catch((err: unknown) => {
    const code = (err as { code?: string } | null)?.code;
    if (code === "CONTEXT_INVALIDATED") contextDead = true;
    /* offline / other — UI still works with empty list */
  });

  function setTab(t: "fill" | "chat" | "profile" | "tracker" | "settings") {
    activeTab = t;
    const buttons: [HTMLElement, typeof t][] = [
      [btnFill, "fill"],
      [btnChat, "chat"],
      [btnProfile, "profile"],
      [btnTracker, "tracker"],
      [btnSettings, "settings"],
    ];
    for (const [b, tabName] of buttons) {
      const on = tabName === t;
      b.style.color = on ? T.primary : T.textMuted;
      b.style.borderBottom = on ? `2px solid ${T.primary}` : "2px solid transparent";
      b.style.background = on ? T.primaryLight : "transparent";
    }
    showTab(t);
  }
  btnFill.onclick     = () => setTab("fill");
  btnChat.onclick     = () => setTab("chat");
  btnProfile.onclick  = () => setTab("profile");
  btnTracker.onclick  = () => setTab("tracker");
  btnSettings.onclick = () => setTab("settings");

  function showTab(t: "fill" | "chat" | "profile" | "tracker" | "settings") {
    // Build each tab the FIRST time it's shown — never tear down afterwards.
    if (t === "fill"     && !fillBuilt)     { renderFill();     fillBuilt     = true; }
    if (t === "chat"     && !chatBuilt)     { renderChat();     chatBuilt     = true; }
    if (t === "profile"  && !profileBuilt)  { renderProfile();  profileBuilt  = true; }
    if (t === "tracker"  && !trackerBuilt)  { renderTracker();  trackerBuilt  = true; }
    if (t === "settings" && !settingsBuilt) { renderSettings(); settingsBuilt = true; }
    fillBody.style.display     = t === "fill"     ? "block" : "none";
    chatBody.style.display     = t === "chat"     ? "block" : "none";
    profileBody.style.display  = t === "profile"  ? "block" : "none";
    trackerBody.style.display  = t === "tracker"  ? "block" : "none";
    settingsBody.style.display = t === "settings" ? "block" : "none";
  }

  // ── AUTO-FILL TAB ──────────────────────────────────────────────────────────
  function renderFill() {
    // Shadow `body` so all the existing `body.append*` calls below target
    // the dedicated fill container, leaving the profile tab DOM intact.
    const body = fillBody;
    const hint = el("p");
    hint.textContent = "Open a job application page, then click Auto-Fill. Everything runs locally — your data never leaves your device.";
    css(hint, { fontSize: "12px", color: T.textMuted, lineHeight: "1.6", margin: "0 0 10px" });
    body.appendChild(hint);

    // ── Keyword Match indicator ─────────────────────────────────────────────
    // Compares user's skills against the job description — no AI needed.
    const jdText = grabJobDescription();
    const userSkills = (profile.skills ?? []).filter((s) => s.trim().length > 0);
    if (jdText && userSkills.length > 0) {
      const jdLower = jdText.toLowerCase();
      const matched = userSkills.filter((s) => jdLower.includes(s.toLowerCase().trim()));
      const missing = userSkills.filter((s) => !jdLower.includes(s.toLowerCase().trim()));
      const pct = Math.round((matched.length / userSkills.length) * 100);
      const good = pct >= 60;

      const matchCard = el("div");
      css(matchCard, {
        borderRadius: "8px", marginBottom: "10px", overflow: "hidden",
        border: `1px solid ${good ? "#bbf7d0" : "#fed7aa"}`,
        background: good ? T.successBg : T.warnBg,
        fontSize: "12px",
      });

      const matchHeader = el("div");
      css(matchHeader, {
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "8px 12px", cursor: missing.length > 0 ? "pointer" : "default",
      });

      const matchLeft = el("span");
      matchLeft.textContent = `🎯 ${matched.length}/${userSkills.length} skills match this role`;
      css(matchLeft, { fontWeight: "600", color: good ? T.successText : T.warnText });

      const matchPct = el("span");
      matchPct.textContent = `${pct}%`;
      css(matchPct, {
        background: good ? T.successBadge : T.warnBadge, color: "#fff",
        padding: "1px 8px", borderRadius: "10px", fontWeight: "700", fontSize: "11px",
      });

      matchHeader.append(matchLeft, matchPct);
      matchCard.appendChild(matchHeader);

      if (missing.length > 0) {
        const matchDetail = el("div");
        css(matchDetail, {
          display: "none", padding: "0 12px 10px",
          borderTop: `1px solid ${good ? "#bbf7d0" : "#fed7aa"}`,
        });

        if (matched.length > 0) {
          const hitLabel = el("div");
          hitLabel.textContent = "✅ In your profile:";
          css(hitLabel, { fontSize: "11px", color: T.textMuted, margin: "8px 0 4px", fontWeight: "600" });
          matchDetail.appendChild(hitLabel);
          const hitTags = el("div"); css(hitTags, { display: "flex", flexWrap: "wrap", gap: "4px" });
          matched.slice(0, 12).forEach((s) => {
            const tag = el("span"); tag.textContent = s;
            css(tag, { background: "#dcfce7", color: "#15803d", padding: "2px 7px", borderRadius: "8px", fontSize: "11px" });
            hitTags.appendChild(tag);
          });
          matchDetail.appendChild(hitTags);
        }

        const missLabel = el("div");
        missLabel.textContent = "⚠ Add to your resume/skills:";
        css(missLabel, { fontSize: "11px", color: T.textMuted, margin: "8px 0 4px", fontWeight: "600" });
        matchDetail.appendChild(missLabel);
        const missTags = el("div"); css(missTags, { display: "flex", flexWrap: "wrap", gap: "4px" });
        missing.slice(0, 12).forEach((s) => {
          const tag = el("span"); tag.textContent = s;
          css(tag, { background: "#fee2e2", color: "#b91c1c", padding: "2px 7px", borderRadius: "8px", fontSize: "11px" });
          missTags.appendChild(tag);
        });
        matchDetail.appendChild(missTags);
        matchCard.appendChild(matchDetail);

        let matchOpen = false;
        matchHeader.onclick = () => {
          matchOpen = !matchOpen;
          matchDetail.style.display = matchOpen ? "block" : "none";
        };
      }

      body.appendChild(matchCard);
    }

    // ── Cover Letter generator ─────────────────────────────────────────────
    const clWrap = el("div");
    css(clWrap, {
      border: `1px solid ${T.border}`, borderRadius: "8px",
      marginBottom: "10px", overflow: "hidden",
    });

    const clHeader = el("div");
    css(clHeader, {
      display: "flex", justifyContent: "space-between", alignItems: "center",
      padding: "8px 12px", background: T.headerBg, cursor: "pointer",
    });
    clHeader.innerHTML = `<span style="font-weight:600;font-size:12px;color:${T.text}">📝 Cover Letter</span><span style="font-size:10px;color:${T.textMuted}">AI-generated ▼</span>`;

    const clBody = el("div");
    css(clBody, { display: "none", padding: "10px 12px" });

    let clExpanded = false;
    let clBuilt = false;

    clHeader.onclick = () => {
      clExpanded = !clExpanded;
      clBody.style.display = clExpanded ? "block" : "none";
      clHeader.querySelector("span:last-child")!.textContent = clExpanded ? "AI-generated ▲" : "AI-generated ▼";
      if (clExpanded && !clBuilt) {
        clBuilt = true;
        buildCoverLetterUI();
      }
    };

    function buildCoverLetterUI() {
      const desc = el("p");
      desc.textContent = "Generate a tailored cover letter using your profile and this job description.";
      css(desc, { fontSize: "12px", color: T.textMuted, lineHeight: "1.5", margin: "0 0 8px" });
      clBody.appendChild(desc);

      const genBtn = el("button") as HTMLButtonElement;
      genBtn.textContent = "✨ Generate Cover Letter";
      css(genBtn, {
        width: "100%", padding: "8px 0", background: T.primary, border: "none",
        borderRadius: "7px", color: "#fff", fontSize: "13px", fontWeight: "600",
        cursor: "pointer", marginBottom: "8px",
      });
      genBtn.onmouseenter = () => { genBtn.style.background = T.primaryHover; };
      genBtn.onmouseleave = () => { genBtn.style.background = T.primary; };
      clBody.appendChild(genBtn);

      const clOutput = el("textarea") as HTMLTextAreaElement;
      clOutput.placeholder = "Your cover letter will appear here…";
      clOutput.readOnly = true;
      css(clOutput, {
        width: "100%", minHeight: "200px", padding: "8px", boxSizing: "border-box",
        border: `1px solid ${T.inputBorder}`, borderRadius: "7px",
        background: T.inputBg, color: T.text, fontSize: "12px",
        fontFamily: "inherit", resize: "vertical", display: "none",
      });
      clBody.appendChild(clOutput);

      const copyRow = el("div");
      css(copyRow, { display: "none", marginTop: "6px", gap: "6px" });

      const copyBtn = el("button") as HTMLButtonElement;
      copyBtn.textContent = "📋 Copy";
      css(copyBtn, {
        flex: "1", padding: "7px 0", background: T.primaryLight, border: `1px solid #bfdbfe`,
        borderRadius: "7px", color: T.primary, fontSize: "12px", fontWeight: "600", cursor: "pointer",
      });
      copyBtn.onclick = () => {
        navigator.clipboard.writeText(clOutput.value).then(() => {
          copyBtn.textContent = "✓ Copied!";
          setTimeout(() => { copyBtn.textContent = "📋 Copy"; }, 1500);
        }).catch(() => { clOutput.select(); document.execCommand("copy"); });
      };
      copyRow.appendChild(copyBtn);
      clBody.appendChild(copyRow);

      genBtn.onclick = async () => {
        if (genBtn.disabled) return;
        const currentJd = grabJobDescription();
        if (!currentJd) {
          clOutput.style.display = "block";
          clOutput.value = "⚠ No job description found on this page. Navigate to the job posting first.";
          return;
        }
        const name = [profile.firstName, profile.lastName].filter(Boolean).join(" ") || "the applicant";
        const question = `Write a professional cover letter for this job. Applicant: ${name}. Current role: ${profile.currentJobTitle || "professional"}. Skills: ${(profile.skills ?? []).slice(0, 15).join(", ")}. Years of experience: ${profile.yearsOfExperience || "several"}. Keep it to 3 paragraphs, ~250 words. Sound human and enthusiastic, not robotic. Tailor it specifically to the role described. Do not include placeholders like [Company Name] — infer from context.`;

        genBtn.disabled = true;
        genBtn.textContent = "✨ Generating…";
        clOutput.style.display = "none";
        copyRow.style.display = "none";

        try {
          const resp = await chrome.runtime.sendMessage({
            type: "CHAT_ASK_SINGLE",
            payload: { question, profile, jobDescription: currentJd.slice(0, 6000), style: "detailed", force: true },
          }) as { answer?: { answer: string }; error?: string } | null;

          if (resp?.error || !resp?.answer) throw new Error(resp?.error || "No response");
          clOutput.value = resp.answer.answer;
          clOutput.style.display = "block";
          copyRow.style.display = "flex";
        } catch (err) {
          clOutput.value = `Error: ${String(err).replace("Error: ", "")}`;
          clOutput.style.display = "block";
        } finally {
          genBtn.disabled = false;
          genBtn.textContent = "✨ Generate Cover Letter";
        }
      };
    }

    clWrap.append(clHeader, clBody);
    body.appendChild(clWrap);

    const btn = actionBtn("⚡ Auto-Fill This Page");
    const stopBtn = el("button") as HTMLButtonElement;
    stopBtn.textContent = "⏹ Stop";
    css(stopBtn, {
      width: "100%", padding: "9px 0", background: "#dc2626", border: "none",
      borderRadius: "7px", color: "#fff", fontSize: "14px", fontWeight: "600",
      cursor: "pointer", display: "none", marginTop: "6px",
    });
    stopBtn.onmouseenter = () => { stopBtn.style.background = "#b91c1c"; };
    stopBtn.onmouseleave = () => { stopBtn.style.background = "#dc2626"; };

    const statusBox = el("div"); statusBox.style.marginTop = "12px";
    body.append(btn, stopBtn, statusBox);

    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = "Detecting fields…"; statusBox.innerHTML = "";
      let stopRequested = false;
      const abortSignal = { aborted: false };
      let resolveStop!: () => void;
      const stopPromise = new Promise<void>((r) => { resolveStop = r; });
      stopBtn.style.display = "block";
      stopBtn.onclick = () => {
        stopRequested = true;
        abortSignal.aborted = true;
        resolveStop();
      };
      // ── beforeunload guard ──────────────────────────────────────────────
      // Workday's session-validation handlers can force-refresh the page if
      // they detect a 401 during auto-save (which our rapid typing can trigger).
      // Register a guard that prompts the user before any unintended navigation
      // happens DURING the autofill run. Removed in finally{} so it doesn't
      // affect the normal user-driven submit afterward.
      const beforeUnloadGuard = (e: BeforeUnloadEvent) => {
        e.preventDefault();
        e.returnValue = "FillR is in the middle of filling — leave anyway?";
        return e.returnValue;
      };
      window.addEventListener("beforeunload", beforeUnloadGuard);
      try {
        const fields = detectFields();

        const iframeFields = await collectCrossOriginIframeFields();
        const seenIds = new Set(fields.map((f) => f.id));
        for (const f of iframeFields) {
          if (!seenIds.has(f.id)) { seenIds.add(f.id); fields.push(f); }
        }
        const fieldMap = new Map(fields.map((f) => [f.id, f]));
        const existingIds = new Set(fields.map((f) => f.id));

        if (!fields.length) throw new Error("No form fields detected on this page.");

        // Auto-upload resume file to any file input on the page (silent —
        // multi-step wizards often have no file input on later steps; that's
        // expected behavior, not an error). SKIP if a file is already attached
        // — the user clicked Auto-Fill twice and we don't want duplicates.
        const resumeFile = await chrome.runtime.sendMessage({ type: "GET_RESUME_FILE" }) as StoredResumeFile | null;
        if (resumeFile && !isResumeAlreadyAttached()) {
          btn.textContent = "Uploading resume…";
          await uploadResumeToForm(resumeFile.base64, resumeFile.fileName, resumeFile.mimeType);
        }

        // Load candidate info file (parsed once on upload). Consulted at
        // fill-time alongside the resume profile — completely DOM-only,
        // ZERO API calls per autofill click.
        const candidateInfo = await chrome.runtime.sendMessage({ type: "GET_CANDIDATE_INFO" });

        btn.textContent = "Expanding & filling sections…";
        const { clicked, filledIds } = await expandAndDetect(existingIds, profile);

        // ── Pre-step: Discover options for custom dropdowns ─────────────────
        // Modern dropdowns (React-Select, MUI, Radix, etc.) don't render their
        // options in the DOM until clicked. We open each one programmatically,
        // scrape the option text, close it, and write the list back into the
        // field. This way the AI gets the actual valid choices instead of
        // guessing — and the filler can do strict-match selection.
        // Cached per-URL in chrome.storage.local for 7 days; subsequent visits
        // skip the click work entirely.
        const staticFieldsForDiscovery = fields.filter((f) => !filledIds.has(f.id));
        // Animate "Reading dropdowns∙∙∙" with rotating dots — same style as
        // "AI analysing∙∙∙". No per-dropdown progress text (the user only
        // cares that work is happening, not which specific question is being
        // scanned at this exact millisecond).
        let dropDotCount = 0;
        const dropAnim = setInterval(() => {
          dropDotCount = (dropDotCount + 1) % 4;
          btn.textContent = "Reading dropdowns" + "∙".repeat(dropDotCount + 1);
        }, 350);
        let discovery: Awaited<ReturnType<typeof discoverDropdownOptions>>;
        try {
          discovery = await discoverDropdownOptions(staticFieldsForDiscovery, {
            abortSignal,
            // No onProgress — keep the button text purely animated. Per-dropdown
            // detail still goes to the console for debugging.
          });
        } finally {
          clearInterval(dropAnim);
        }
        // ── Step 1: classify ALL fields via DOM + heuristics (NO API calls) ──
        // The classifier walks the field list and resolves each one via:
        //   1. Profile custom answers
        //   2. Candidate-info file custom answers
        //   3. Candidate-info structured rules (EEO / pay / IDs / behavioral)
        //   4. Resume profile heuristic match (name/email/phone/etc.)
        // Everything runs locally — Gemini is no longer called per autofill click.
        btn.textContent = "Matching fields…";
        const staticFields = fields.filter((f) => !filledIds.has(f.id));

        const classifyRes = await chrome.runtime.sendMessage({
          type: "CLASSIFY_FIELDS",
          payload: {
            fields: staticFields,
            profile,
            candidateInfo,
            // Convert admin answers map → array of { keyword, value } for the matcher.
            // The matcher uses the same fuzzy/word-level logic as customAnswers.
            adminAnswers: Object.entries(adminAnswers)
              .filter(([_, v]) => v && v.trim())
              .map(([keyword, value]) => ({ keyword, value })),
          },
        }) as { mappings: FieldMapping[] };
        const allMappingsRaw: FieldMapping[] = classifyRes?.mappings ?? [];

        // Diagnostic — JOINS the field list (with labels) and the classify
        // mappings so each row tells the full story in ONE place: what we
        // detected, what label we extracted, what key the heuristic matched,
        // what value resolved, and — when nothing fills — exactly WHY.
        // Suppressed when there are no fields (keeps the console clean on
        // pages that aren't job applications).
        try {
          if (staticFields.length === 0) {
            // Nothing to diagnose
          } else {
          const mappingById = new Map(allMappingsRaw.map((m) => [m.fieldId, m]));
          console.groupCollapsed(`[FillR] field-by-field diagnosis — ${staticFields.length} field(s)`);
          for (const f of staticFields) {
            const m = mappingById.get(f.id);
            const label = (f.label || "").trim();
            const labelPreview = label ? label.slice(0, 90) : "(EMPTY LABEL)";
            const value = m?.value ?? "";
            const key = m?.profileKey ?? null;
            let reason = "";
            if (m?.skipped)         reason = `skipped — ${m.skipReason ?? "intentional"}`;
            else if (value)         reason = `WILL FILL with ${JSON.stringify(value)}`;
            else if (!label)        reason = "NO FILL — label extraction returned EMPTY. Resolver couldn't find any nearby text. Check DOM structure for <label> or aria-label.";
            else if (key)           reason = `NO FILL — matched key="${key}" but resolveValue() returned empty. Profile field is unset and no smart-default applies.`;
            else                    reason = `NO FILL — no heuristic pattern matched the label "${labelPreview}". Add a pattern OR a custom answer / admin question for this question.`;
            console.log(`  [${f.tagName}#${f.id.slice(0, 24)}…]  label="${labelPreview}"\n    → key=${key ?? "(none)"}  value=${JSON.stringify(value)}  ${reason}`);
          }
          console.groupEnd();
          }
        } catch { /* console grouping is non-essential */ }

        const aiErrorMsg = "";

        if (stopRequested) {
          stopBtn.style.display = "none";
          btn.disabled = false; btn.textContent = "⚡ Auto-Fill This Page";
          statusBox.innerHTML = `<p style="color:${T.textMuted};font-size:12px;text-align:center;margin:0">Stopped before fill.</p>`;
          return;
        }

        // ── Step 2: fill simple fields synchronously ─────────────────────────
        // Custom dropdowns are skipped here and handled async below.
        btn.textContent = "Filling fields…";
        const simpleMappings = allMappingsRaw;
        const aiMappings: FieldMapping[] = [];  // legacy var kept to keep render code unchanged
        fillFields(simpleMappings);

        // ── Step 4: async dropdown selection (fast polling, abort-aware) ──────
        btn.textContent = "Selecting options…";
        const allMappings = [...simpleMappings, ...aiMappings];
        await Promise.race([
          fillCustomDropdowns(allMappings, abortSignal),
          new Promise<void>((resolve) => setTimeout(resolve, 25000)),
          stopPromise,
        ]);

        // ── Step 5: final re-fill — restore plain text/select values React reverted ─
        // IMPORTANT: NEVER re-fill autocomplete/combobox/React-Select inputs here.
        // Re-filling them re-triggers the dropdown cycle which clears the field again.
        if (!stopRequested) {
          for (const mapping of allMappings) {
            if (mapping.skipped || !mapping.value) continue;
            if (mapping.fieldId.startsWith("galaxy-radio-")) continue;
            const el = document.getElementById(mapping.fieldId) as HTMLElement | null;
            if (!el) continue;
            const tag = el.tagName;

            if (tag === "INPUT") {
              const inp = el as HTMLInputElement;
              // Skip ALL autocomplete / combobox / React-Select inputs — these are
              // controlled by React state; re-filling opens the dropdown and clears them.
              const role = inp.getAttribute("role") ?? "";
              if (role === "combobox" || inp.hasAttribute("list") ||
                  inp.getAttribute("aria-autocomplete") ||
                  /^react-select-\d+-input$/.test(inp.id)) continue;
              // Skip MM/YYYY masked inputs — those are handled by fillCustomDropdowns
              // through the typing/paste/picker cascade. Re-running fillFields here
              // would set the full string in one shot which the mask rejects.
              if (/^M+\s*\/\s*Y+$/i.test(inp.placeholder ?? "")) continue;
              // Only re-fill if value was actually reverted
              if (inp.value.trim() === mapping.value.trim()) continue;
              fillFields([mapping]);

            } else if (tag === "TEXTAREA") {
              const ta = el as HTMLTextAreaElement;
              if (ta.value.trim() === mapping.value.trim()) continue;
              fillFields([mapping]);

            } else if (tag === "SELECT") {
              // Only re-fill native selects that lost their value
              const sel = el as HTMLSelectElement;
              const currentText = sel.options[sel.selectedIndex]?.text?.toLowerCase().trim() ?? "";
              const expected = mapping.value.toLowerCase().trim();
              if (currentText === expected || currentText.includes(expected)) continue;
              fillFields([mapping]);
            }
            // Custom dropdown divs (React-Select triggers) are intentionally skipped —
            // they were already handled by clickSelectOption above.
          }
        }

        stopBtn.style.display = "none";

        // Dedupe by fieldId. Some fields appear in BOTH simpleMappings (heuristic
        // skipped → escalated to AI) AND aiMappings (AI also skipped). Without
        // dedup, the Skipped breakdown shows the same question twice. Prefer
        // the AI result since it ran second and has the final say.
        const mergedById = new Map<string, FieldMapping>();
        for (const m of simpleMappings) mergedById.set(m.fieldId, m);
        for (const m of aiMappings) mergedById.set(m.fieldId, m);  // overwrites simple
        const mappings = Array.from(mergedById.values());
        const result = { filled: mappings.filter((m) => !m.skipped && m.value).length };

        // Log this application to the tracker (fire-and-forget).
        if (!stopRequested && result.filled > 0) {
          const { jobTitle, company } = parseJobTitleAndCompany();
          chrome.runtime.sendMessage({
            type: "LOG_APPLICATION",
            payload: {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              timestamp: Date.now(),
              url: window.location.href,
              jobTitle,
              company,
              atsName: detectAts(window.location.href),
              fieldsFilled: result.filled,
              resumeUploaded: !!(resumeFile),
            } satisfies ApplicationEntry,
          }).catch(() => null);
          // Refresh tracker tab if it was already opened this session.
          if (trackerBuilt) renderTracker();
        }

        // Skipped list = ONLY fields the extension actually engaged with:
        //   1. Deliberate skips (file upload, password, intentional) — `m.skipped`.
        //   2. Profile-matched fields the user hasn't supplied data for — has
        //      profileKey but empty value.
        // Excludes the long tail of random page UI (settings, sidebar items,
        // search boxes) that the classifier silently ignored.
        const skipped = mappings.filter((m) => m.skipped || (m.profileKey != null && !m.value));
        console.log(`[Galaxy Auto-Filler] Done — ${result.filled} filled, ${skipped.length} skipped`);

        // ── Render results ──────────────────────────────────────────────────────
        statusBox.innerHTML = "";

        const filledCard = el("div");
        css(filledCard, {
          display: "flex", justifyContent: "space-between", alignItems: "center",
          background: T.successBg, borderRadius: "8px", padding: "10px 14px", marginBottom: "8px",
          border: `1px solid #bbf7d0`,
        });
        filledCard.innerHTML = `<span style="color:${T.successText};font-weight:600">✓ Fields filled</span><span style="background:${T.successBadge};color:#fff;padding:2px 10px;border-radius:10px;font-weight:700">${result.filled}</span>`;
        statusBox.appendChild(filledCard);

        if (discovery.discovered.size > 0) {
          const dropCard = el("div");
          css(dropCard, {
            background: T.primaryLight, borderRadius: "8px", padding: "8px 14px",
            marginBottom: "8px", fontSize: "12px", color: T.primary,
            border: `1px solid #bfdbfe`,
          });
          const cacheLabel = discovery.cacheHits > 0 ? ` (${discovery.cacheHits} from cache)` : "";
          dropCard.textContent = `🔍 Scanned ${discovery.discovered.size} dropdown(s) for valid options${cacheLabel}`;
          statusBox.appendChild(dropCard);
        }

        if (resumeFile) {
          const resumeCard = el("div");
          css(resumeCard, {
            background: T.primaryLight, borderRadius: "8px", padding: "8px 14px",
            marginBottom: "8px", fontSize: "12px", color: T.primary,
            border: `1px solid #bfdbfe`,
          });
          resumeCard.textContent = `📎 Resume uploaded: ${resumeFile.fileName}`;
          statusBox.appendChild(resumeCard);
        }

        if (aiErrorMsg) {
          const errCard = el("div");
          css(errCard, {
            background: "#fff1f2", borderRadius: "8px", padding: "8px 14px",
            marginBottom: "8px", fontSize: "12px", color: "#be123c",
            border: `1px solid #fecdd3`,
          });
          errCard.textContent = `⚠ AI error: ${aiErrorMsg}`;
          statusBox.appendChild(errCard);
        }

        if (clicked) {
          const dynCard = el("div");
          css(dynCard, {
            background: T.primaryLight, borderRadius: "8px", padding: "8px 14px",
            marginBottom: "8px", fontSize: "12px", color: T.primary,
            border: `1px solid #bfdbfe`,
          });
          dynCard.textContent = `↳ Expanded ${clicked} section(s) and filled with resume data`;
          statusBox.appendChild(dynCard);
        }

        if (skipped.length) {
          const toggle = el("div");
          css(toggle, {
            display: "flex", justifyContent: "space-between", alignItems: "center",
            background: T.warnBg, borderRadius: "8px", padding: "10px 14px",
            cursor: "pointer", userSelect: "none", border: `1px solid #fed7aa`,
          });

          const leftSide = el("div");
          css(leftSide, { display: "flex", alignItems: "center", gap: "8px" });
          leftSide.innerHTML = `<span style="color:${T.warnText};font-weight:600">⚠ Skipped</span><span style="background:${T.warnBadge};color:#fff;padding:2px 10px;border-radius:10px;font-weight:700">${skipped.length}</span>`;

          const arrow = el("span"); arrow.textContent = "▼";
          css(arrow, { color: T.warnText, fontSize: "11px", display: "inline-block" });
          toggle.append(leftSide, arrow);

          const list = el("div");
          css(list, {
            background: "#fff7ed", borderRadius: "0 0 8px 8px",
            borderTop: `1px solid #fed7aa`, display: "none",
            maxHeight: "180px", overflowY: "auto",
          });

          skipped.forEach((m) => {
            const f = fieldMap.get(m.fieldId);
            const label = f?.label || f?.name || f?.placeholder || m.fieldId;
            const reason = m.skipReason || "No matching profile field";
            const row = el("div");
            css(row, { padding: "7px 14px", borderBottom: `1px solid #fed7aa`, fontSize: "12px" });
            row.innerHTML = `<div style="color:${T.text};font-weight:600;margin-bottom:2px">${esc(label)}</div><div style="color:${T.textMuted}">${esc(reason)}</div>`;
            list.appendChild(row);
          });

          statusBox.append(toggle, list);
          let open = false;
          toggle.onclick = () => {
            open = !open;
            list.style.display = open ? "block" : "none";
            arrow.textContent = open ? "▲" : "▼";
            toggle.style.borderRadius = open ? "8px 8px 0 0" : "8px";
          };
        }

      } catch (err) {
        const msg = String(err);
        if (/Extension context invalidated|context invalidated|Could not establish connection/i.test(msg)) {
          statusBox.innerHTML = "";
          const warn = el("div");
          css(warn, {
            background: "#fff7ed", border: "1px solid #fed7aa",
            borderRadius: "8px", padding: "10px 12px", fontSize: "12px",
            color: "#9a3412", lineHeight: "1.5", textAlign: "left",
          });
          warn.innerHTML = `<strong>⚠ Extension was updated.</strong><br>Reload this page to reconnect (<kbd style="background:#fff;border:1px solid #ccc;padding:1px 5px;border-radius:3px">F5</kbd>).`;
          const reloadBtn = actionBtn("🔄 Reload this page");
          reloadBtn.style.marginTop = "8px";
          reloadBtn.onclick = () => location.reload();
          statusBox.append(warn, reloadBtn);
        } else {
          statusBox.innerHTML = `<p style="color:#dc2626;font-size:12px;text-align:center;margin:0">${esc(msg.replace("Error: ", ""))}</p>`;
        }
      } finally {
        btn.disabled = false; btn.textContent = "⚡ Auto-Fill This Page";
        stopBtn.style.display = "none";
        window.removeEventListener("beforeunload", beforeUnloadGuard);
      }
    };
  }

  // ── CHAT TAB ──────────────────────────────────────────────────────────────
  // JD-aware Q&A. Each Ask fires the ACTIVE style first (fast, single Gemini
  // call) and the other style warms in the background, so toggling Short ↔
  // Detailed feels instant. Service worker owns the Gemini key + cache.
  interface ChatTurn {
    question: string;
    short?: ChatAnswerPayload;
    detailed?: ChatAnswerPayload;
    error?: string;
    /** Style(s) currently loading — empty when nothing in flight. */
    loadingStyles: Set<"short" | "detailed">;
  }

  function renderChat() {
    const body = chatBody;
    body.innerHTML = "";

    let chatStyle: "short" | "detailed" = "short";
    const turns: ChatTurn[] = [];

    let jobDescription = grabJobDescription();

    // ── JD-captured card (expandable) ─────────────────────────────────────
    // Click the header to toggle a panel that shows the actual captured text
    // so you can verify what's being sent as context.
    const jdCard = el("div");
    css(jdCard, {
      background: jobDescription ? T.successBg : T.warnBg,
      border: `1px solid ${jobDescription ? "#bbf7d0" : "#fed7aa"}`,
      borderRadius: "8px", marginBottom: "10px",
      fontSize: "12px", color: jobDescription ? T.successText : T.warnText,
      overflow: "hidden",
    });
    const jdHeader = el("div");
    css(jdHeader, {
      display: "flex", alignItems: "center", gap: "8px",
      padding: "8px 12px", cursor: jobDescription ? "pointer" : "default",
      userSelect: "none",
    });
    const dot = el("span");
    css(dot, {
      width: "8px", height: "8px", borderRadius: "50%",
      background: jobDescription ? T.successBadge : T.warnBadge,
      flexShrink: "0",
    });
    const jdText = el("span");
    css(jdText, { flex: "1" });
    const jdRefreshBtn = el("button") as HTMLButtonElement;
    jdRefreshBtn.textContent = "↻";
    jdRefreshBtn.title = "Re-capture job description from this page";
    css(jdRefreshBtn, {
      background: "transparent", border: "none", color: "inherit",
      fontSize: "13px", cursor: "pointer", padding: "0 4px",
    });
    const jdChevron = el("span");
    css(jdChevron, { fontSize: "10px", color: "inherit", flexShrink: "0", transition: "transform 0.15s" });
    jdHeader.append(dot, jdText, jdRefreshBtn, jdChevron);

    // Expandable body shows the actual captured text
    const jdBody = el("pre");
    css(jdBody, {
      display: "none", margin: "0", padding: "8px 12px 12px",
      maxHeight: "200px", overflowY: "auto",
      whiteSpace: "pre-wrap", wordBreak: "break-word",
      fontFamily: "inherit", fontSize: "11px",
      borderTop: `1px solid ${jobDescription ? "#bbf7d0" : "#fed7aa"}`,
      background: T.bg, color: T.text, lineHeight: "1.5",
    });

    let jdExpanded = false;
    function updateJdCard() {
      const has = !!jobDescription;
      jdCard.style.background    = has ? T.successBg : T.warnBg;
      jdCard.style.color         = has ? T.successText : T.warnText;
      jdCard.style.borderColor   = has ? "#bbf7d0" : "#fed7aa";
      jdBody.style.borderTopColor = has ? "#bbf7d0" : "#fed7aa";
      dot.style.background       = has ? T.successBadge : T.warnBadge;
      jdHeader.style.cursor      = has ? "pointer" : "default";
      jdText.textContent = has
        ? `Job description captured · ${jobDescription.length.toLocaleString()} chars used as context`
        : "No job-description text found on this page.";
      jdChevron.textContent      = has ? (jdExpanded ? "▲" : "▼") : "";
      jdBody.textContent         = jobDescription;
      jdBody.style.display       = jdExpanded && has ? "block" : "none";
    }
    updateJdCard();

    jdHeader.onclick = (e) => {
      // Ignore clicks that originated on the refresh button
      if (e.target === jdRefreshBtn) return;
      if (!jobDescription) return;
      jdExpanded = !jdExpanded;
      updateJdCard();
    };
    jdRefreshBtn.onclick = (e) => {
      e.stopPropagation();
      jobDescription = grabJobDescription();
      // Cap-1 expand so user can see the new text
      jdExpanded = jdExpanded && !!jobDescription;
      updateJdCard();
    };

    jdCard.append(jdHeader, jdBody);
    body.appendChild(jdCard);

    // ── Style toggle + Clear ──────────────────────────────────────────────
    const toolbar = el("div");
    css(toolbar, {
      display: "flex", alignItems: "center", gap: "6px",
      marginBottom: "10px",
    });
    const mkStyleBtn = (label: string, s: "short" | "detailed"): HTMLButtonElement => {
      const b = el("button") as HTMLButtonElement;
      b.textContent = label;
      b.dataset.style = s;
      css(b, {
        background: "transparent", border: "none", borderBottom: "2px solid transparent",
        padding: "6px 8px", fontSize: "13px", fontWeight: "600",
        color: T.textMuted, cursor: "pointer",
      });
      b.onclick = () => {
        chatStyle = s;
        applyStyleToggle();
        renderTurns();
      };
      return b;
    };
    const shortBtn    = mkStyleBtn("Short", "short");
    const detailedBtn = mkStyleBtn("Detailed", "detailed");
    function applyStyleToggle() {
      for (const [b, s] of [[shortBtn, "short"], [detailedBtn, "detailed"]] as const) {
        const on = chatStyle === s;
        b.style.color = on ? T.primary : T.textMuted;
        b.style.borderBottom = on ? `2px solid ${T.primary}` : "2px solid transparent";
      }
    }
    applyStyleToggle();

    const spacer = el("div"); css(spacer, { flex: "1" });

    const clearBtn = el("button") as HTMLButtonElement;
    clearBtn.textContent = "Clear";
    css(clearBtn, {
      background: "transparent", border: "none", color: T.textMuted,
      fontSize: "12px", fontWeight: "600", cursor: "pointer", padding: "4px 6px",
    });
    clearBtn.onclick = () => {
      turns.length = 0;
      renderTurns();
      chrome.runtime.sendMessage({ type: "CHAT_CLEAR_CACHE" }).catch(() => null);
    };

    toolbar.append(shortBtn, detailedBtn, spacer, clearBtn);
    body.appendChild(toolbar);

    // ── Message window ────────────────────────────────────────────────────
    const win = el("div");
    css(win, {
      display: "flex", flexDirection: "column", gap: "10px",
      maxHeight: "320px", overflowY: "auto", marginBottom: "10px",
      paddingRight: "4px",
    });
    body.appendChild(win);

    function renderTurns() {
      win.innerHTML = "";
      if (!turns.length) {
        const empty = el("p");
        empty.textContent = "Ask anything about this role — your resume + the job description on this page are the context.";
        css(empty, { color: T.textMuted, fontSize: "12px", textAlign: "center", margin: "12px 0" });
        win.appendChild(empty);
        return;
      }
      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i];

        // User bubble (right-aligned)
        const userMsg = el("div");
        css(userMsg, {
          alignSelf: "flex-end", maxWidth: "85%",
          background: T.primaryLight, color: T.primary,
          padding: "8px 12px", borderRadius: "10px 10px 2px 10px",
          fontSize: "13px", lineHeight: "1.4",
        });
        userMsg.textContent = turn.question;
        win.appendChild(userMsg);

        // Assistant bubble (left-aligned)
        const aiMsg = el("div");
        css(aiMsg, {
          alignSelf: "flex-start", maxWidth: "95%",
          background: T.sectionBg, color: T.text,
          padding: "10px 12px", borderRadius: "10px 10px 10px 2px",
          fontSize: "13px", lineHeight: "1.5", whiteSpace: "pre-wrap",
        });

        const payload = chatStyle === "detailed" ? turn.detailed : turn.short;
        const isLoadingThisStyle = turn.loadingStyles.has(chatStyle);

        if (isLoadingThisStyle && !payload) {
          aiMsg.textContent = "Thinking…";
          aiMsg.style.fontStyle = "italic";
          aiMsg.style.color = T.textMuted;
        } else if (turn.error && !payload) {
          aiMsg.textContent = `Error: ${turn.error}`;
          aiMsg.style.background = "#fff1f2";
          aiMsg.style.color = "#be123c";
        } else if (payload) {
          aiMsg.textContent = payload.answer || "(no answer)";

          // Footer: Copy + Regenerate buttons (no confidence/source tags)
          const footer = el("div");
          css(footer, {
            display: "flex", gap: "6px", justifyContent: "flex-end",
            marginTop: "8px", paddingTop: "8px",
            borderTop: `1px solid ${T.border}`,
          });

          const copyBtn = el("button") as HTMLButtonElement;
          copyBtn.innerHTML = "<span style='font-size:11px'>📋</span> Copy";
          css(copyBtn, {
            display: "inline-flex", alignItems: "center", gap: "4px",
            background: T.bg, border: `1px solid ${T.border}`,
            color: T.textMuted, fontSize: "11px", fontWeight: "600",
            padding: "5px 10px", borderRadius: "6px", cursor: "pointer",
            fontFamily: "inherit",
          });
          copyBtn.onmouseenter = () => { copyBtn.style.background = T.sectionBg; };
          copyBtn.onmouseleave = () => { copyBtn.style.background = T.bg; };
          copyBtn.onclick = () => {
            const text = payload.answer || "";
            navigator.clipboard?.writeText(text).then(() => {
              copyBtn.innerHTML = "<span style='font-size:11px'>✓</span> Copied";
              setTimeout(() => { copyBtn.innerHTML = "<span style='font-size:11px'>📋</span> Copy"; }, 1200);
            }).catch(() => { copyBtn.textContent = "✗"; });
          };

          const regenBtn = el("button") as HTMLButtonElement;
          regenBtn.innerHTML = "<span style='font-size:11px'>↻</span> Regenerate";
          css(regenBtn, {
            display: "inline-flex", alignItems: "center", gap: "4px",
            background: T.bg, border: `1px solid ${T.border}`,
            color: T.textMuted, fontSize: "11px", fontWeight: "600",
            padding: "5px 10px", borderRadius: "6px", cursor: "pointer",
            fontFamily: "inherit",
          });
          regenBtn.onmouseenter = () => { regenBtn.style.background = T.sectionBg; };
          regenBtn.onmouseleave = () => { regenBtn.style.background = T.bg; };
          regenBtn.onclick = () => regenerateTurn(i);

          footer.append(copyBtn, regenBtn);
          aiMsg.appendChild(footer);
        } else {
          // No payload yet for this style and not loading — happens briefly
          // before the background warm-fetch kicks in. Show a soft hint.
          aiMsg.textContent = "Loading…";
          aiMsg.style.fontStyle = "italic";
          aiMsg.style.color = T.textMuted;
        }
        win.appendChild(aiMsg);
      }
      // Auto-scroll to bottom
      win.scrollTop = win.scrollHeight;
    }
    renderTurns();

    // ── Network: fetch one style for a turn ───────────────────────────────
    // `silentError` skips writing to turn.error — used for background warm
    // fetches so a failed background call doesn't override a working answer.
    async function fetchStyle(
      turn: ChatTurn,
      style: "short" | "detailed",
      opts: { force?: boolean; silentError?: boolean } = {},
    ) {
      const { force = false, silentError = false } = opts;
      turn.loadingStyles.add(style);
      renderTurns();
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "CHAT_ASK_SINGLE",
          payload: { question: turn.question, profile, jobDescription, style, force },
        }) as ChatAskSingleResponse | null;
        if (!resp || resp.error) {
          if (!silentError) turn.error = resp?.error || "No response from the service worker.";
        } else if (resp.answer) {
          if (style === "short") turn.short = resp.answer;
          else turn.detailed = resp.answer;
        }
      } catch (err) {
        if (!silentError) turn.error = String(err);
      } finally {
        turn.loadingStyles.delete(style);
        renderTurns();
      }
    }

    async function regenerateTurn(idx: number) {
      const turn = turns[idx];
      if (!turn || turn.loadingStyles.has(chatStyle)) return;
      // Clear the current style so the bubble shows "Thinking…" while the
      // fresh answer is on the wire; the other style stays as-is (cached).
      if (chatStyle === "short") turn.short = undefined;
      else turn.detailed = undefined;
      turn.error = undefined;
      await fetchStyle(turn, chatStyle, { force: true });
      // Also refresh the other style in the background so the toggle is in sync
      const otherStyle: "short" | "detailed" = chatStyle === "short" ? "detailed" : "short";
      fetchStyle(turn, otherStyle, { force: true, silentError: true }).catch(() => null);
    }

    // ── Input row ─────────────────────────────────────────────────────────
    const form = el("form") as HTMLFormElement;
    css(form, { display: "flex", gap: "6px", alignItems: "stretch" });
    const ta = document.createElement("textarea");
    ta.placeholder = "Ask a question about this role…";
    ta.rows = 2;
    css(ta, {
      flex: "1", padding: "8px 10px", boxSizing: "border-box",
      background: T.inputBg, border: `1px solid ${T.inputBorder}`,
      borderRadius: "8px", color: T.text, fontSize: "13px",
      outline: "none", fontFamily: "inherit", resize: "vertical",
      minHeight: "44px",
    });
    const askBtn = el("button") as HTMLButtonElement;
    askBtn.type = "submit";
    askBtn.textContent = "Ask";
    css(askBtn, {
      background: T.primary, color: "#fff", border: "none",
      borderRadius: "8px", padding: "0 16px", fontSize: "13px",
      fontWeight: "700", cursor: "pointer", flexShrink: "0",
    });
    askBtn.onmouseenter = () => { if (!askBtn.disabled) askBtn.style.background = T.primaryHover; };
    askBtn.onmouseleave = () => { if (!askBtn.disabled) askBtn.style.background = T.primary; };

    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.append(ta, askBtn);
    body.appendChild(form);

    // ── Footer hint ───────────────────────────────────────────────────────
    const footer = el("p");
    footer.textContent = "Both Short and Detailed answers are generated from one Ask. Switch tabs to compare.";
    css(footer, { fontSize: "11px", color: T.textMuted, textAlign: "center", margin: "8px 0 0", lineHeight: "1.4" });
    body.appendChild(footer);

    // ── Submit handler ────────────────────────────────────────────────────
    // Lazy strategy: fetch the ACTIVE style first so the user sees an answer
    // as soon as possible, then warm the OTHER style in the background so
    // toggling Short ↔ Detailed feels instant (no second wait).
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = ta.value.trim();
      if (!q) return;
      if (!profile.firstName && !profile.lastName && !(profile.skills ?? []).length) {
        const turn: ChatTurn = {
          question: q,
          loadingStyles: new Set(),
          error: "Upload your resume on the Profile tab first — Chat needs your background as context.",
        };
        turns.push(turn);
        ta.value = "";
        renderTurns();
        return;
      }
      ta.value = "";

      const turn: ChatTurn = { question: q, loadingStyles: new Set() };
      turns.push(turn);
      askBtn.disabled = true;
      askBtn.style.opacity = "0.7";

      const activeStyle = chatStyle;
      const otherStyle: "short" | "detailed" = activeStyle === "short" ? "detailed" : "short";

      // 1) Foreground: get the active style first — UI unblocks the moment
      //    this returns.
      await fetchStyle(turn, activeStyle);
      askBtn.disabled = false;
      askBtn.style.opacity = "1";

      // 2) Background: warm the other style so a tab switch is instant.
      //    Fire-and-forget — errors here are silent.
      fetchStyle(turn, otherStyle, { silentError: true }).catch(() => null);
    });
  }

  // ── PROFILE TAB ────────────────────────────────────────────────────────────
  function renderProfile() {
    // Shadow `body` so all the existing `body.append*` calls inside this
    // function target the dedicated profile container.
    const body = profileBody;

    // Wipe previous render — this function is called again when admin
    // questions refresh from GitHub, and without this reset every section
    // (resume upload, candidate-info upload, manual fields) would duplicate.
    body.innerHTML = "";

    // ── Resume upload (primary) ──────────────────────────────────────────
    const uploadSection = el("div");
    css(uploadSection, {
      background: T.primaryLight, border: `1px dashed #93c5fd`,
      borderRadius: "10px", padding: "14px", marginBottom: "16px", textAlign: "center",
    });

    const uploadTitle = el("p");
    css(uploadTitle, { fontWeight: "700", fontSize: "14px", color: T.primary, margin: "0 0 4px" });

    const uploadHint = el("p");
    css(uploadHint, { fontSize: "11px", color: T.textMuted, margin: "0 0 10px", lineHeight: "1.4" });

    const fileInput = document.createElement("input");
    fileInput.type = "file"; fileInput.accept = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    fileInput.style.display = "none";

    const uploadBtn = actionBtn("📂 Choose Resume File");
    uploadBtn.style.marginTop = "0";
    uploadBtn.onclick = () => fileInput.click();

    // Custom secondary button — bypasses actionBtn() because that helper
    // attaches mouseenter/mouseleave handlers that reset background to blue.
    const clearBtn = document.createElement("button");
    clearBtn.textContent = "🗑 Clear & re-upload";
    css(clearBtn, {
      width: "100%", padding: "9px 0",
      background: "#ffffff", color: "#475569",
      border: "1px solid #cbd5e1", borderRadius: "7px",
      fontSize: "13px", fontWeight: "600",
      cursor: "pointer", display: "block", marginTop: "8px",
    });
    clearBtn.onmouseenter = () => { clearBtn.style.background = "#f1f5f9"; clearBtn.style.borderColor = "#94a3b8"; };
    clearBtn.onmouseleave = () => { clearBtn.style.background = "#ffffff"; clearBtn.style.borderColor = "#cbd5e1"; };
    clearBtn.onclick = async () => {
      await chrome.runtime.sendMessage({ type: "SAVE_RESUME_FILE", payload: null });
      renderUploadState(null);
    };

    const parseStatus = el("div"); parseStatus.style.marginTop = "10px";

    uploadSection.append(uploadTitle, uploadHint, uploadBtn, clearBtn, fileInput, parseStatus);
    body.appendChild(uploadSection);

    // Render based on whether a resume is already saved.
    // savedFile=null → show upload UI. savedFile=info → show saved status + clear.
    function renderUploadState(savedFile: StoredResumeFile | null) {
      if (savedFile) {
        const sizeKB = Math.round(savedFile.base64.length * 0.75 / 1024);
        uploadTitle.textContent = "✓ Resume saved";
        uploadTitle.style.color = T.successText;
        uploadHint.textContent = `${savedFile.fileName} (${sizeKB} KB) — will be uploaded to forms automatically`;
        uploadBtn.style.display = "none";
        clearBtn.style.display = "block";
      } else {
        uploadTitle.textContent = "📄 Upload Resume";
        uploadTitle.style.color = T.primary;
        uploadHint.textContent = "PDF, DOC, DOCX — Gemini AI extracts info AND uploads file to forms";
        uploadBtn.style.display = "block";
        clearBtn.style.display = "none";
      }
    }

    // Initial state: check storage for existing resume
    chrome.runtime.sendMessage({ type: "GET_RESUME_FILE" }, (saved: StoredResumeFile | null) => {
      renderUploadState(saved);
    });

    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;

      parseStatus.innerHTML = `<p style="color:${T.primary};font-size:12px;text-align:center">⏳ Saving file & analysing with Gemini AI…</p>`;
      uploadBtn.disabled = true;
      uploadBtn.textContent = "Saving…";

      try {
        const base64 = await fileToBase64(file);
        const mimeType = file.type || "application/pdf";

        // Save the raw file first so Auto-Fill can still upload it to forms
        // even if AI analysis fails.
        await chrome.runtime.sendMessage({
          type: "SAVE_RESUME_FILE",
          payload: { base64, fileName: file.name, mimeType },
        });
        renderUploadState({ base64, fileName: file.name, mimeType });

        // DOCX needs client-side text extraction (Gemini's inline_data only
        // accepts PDF/images). For PDF we let Gemini read the file natively.
        uploadBtn.textContent = "Analysing…";
        const precomputedText = (mimeType === DOCX_MIME || /\.docx$/i.test(file.name))
          ? await extractTextFromFile(base64, mimeType, file.name)
          : undefined;

        const aiResp = await chrome.runtime.sendMessage({
          type: "PARSE_RESUME",
          payload: { fileData: base64, mimeType, fileName: file.name, precomputedText },
        }) as ParseResumeResponse | null;

        if (!aiResp || aiResp.error) {
          throw new Error(aiResp?.error || "Gemini did not return a profile. Check your API key & network.");
        }
        const extracted = aiResp.profile;
        const populatedCount = countPopulatedFields(extracted);
        if (populatedCount === 0) {
          throw new Error("Gemini analysed the resume but extracted zero fields. Open chrome://extensions → service-worker DevTools and check the [FillR][Gemini] logs.");
        }
        const summary = aiResp.summary;

        // Merge extracted profile
        profile = {
          ...profile,
          ...extracted,
          workExperiences: extracted.workExperiences?.length ? extracted.workExperiences : profile.workExperiences,
          educationHistory: extracted.educationHistory?.length ? extracted.educationHistory : profile.educationHistory,
          skills:           extracted.skills?.length           ? extracted.skills           : profile.skills,
          certifications:   extracted.certifications?.length   ? extracted.certifications   : profile.certifications,
        };

        parseStatus.innerHTML = "";
        const summaryBox = el("div");
        css(summaryBox, {
          background: T.successBg, border: `1px solid #bbf7d0`,
          borderRadius: "8px", padding: "10px 12px", fontSize: "12px",
          color: T.successText, lineHeight: "1.7", whiteSpace: "pre-line", marginBottom: "8px",
        });
        summaryBox.textContent = (summary ? summary + "\n" : "") + `🤖 Gemini extracted ${populatedCount} field${populatedCount === 1 ? "" : "s"}`;
        parseStatus.appendChild(summaryBox);

        const saveNowBtn = actionBtn("✓ Save Extracted Profile");
        saveNowBtn.style.marginTop = "0";
        saveNowBtn.onclick = () => {
          chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile }, () => {
            // Brief confirmation, then collapse the whole post-analysis block —
            // the saved resume card above already conveys "everything is stored".
            saveNowBtn.textContent = "✓ Saved!";
            saveNowBtn.style.background = "#16a34a";
            setTimeout(() => { parseStatus.innerHTML = ""; }, 1200);
          });
        };
        parseStatus.appendChild(saveNowBtn);

        renderManualFields();

      } catch (err) {
        const msg = String(err);
        if (/Extension context invalidated|context invalidated|Could not establish connection/i.test(msg)) {
          // Extension was reloaded; the orphaned content script can no longer
          // talk to the service worker. The only fix is reloading this page.
          parseStatus.innerHTML = "";
          const warn = el("div");
          css(warn, {
            background: "#fff7ed", border: "1px solid #fed7aa",
            borderRadius: "8px", padding: "10px 12px", fontSize: "12px",
            color: "#9a3412", lineHeight: "1.5", textAlign: "left",
          });
          warn.innerHTML = `<strong>⚠ Extension was updated.</strong><br>This page needs to reload to reconnect. Click below or press <kbd style="background:#fff;border:1px solid #ccc;padding:1px 5px;border-radius:3px">F5</kbd>.`;
          const reloadBtn = actionBtn("🔄 Reload this page");
          reloadBtn.style.marginTop = "8px";
          reloadBtn.onclick = () => location.reload();
          parseStatus.append(warn, reloadBtn);
        } else {
          parseStatus.innerHTML = `<p style="color:#dc2626;font-size:12px;text-align:center">${esc(msg.replace("Error: ", ""))}</p>`;
        }
      } finally {
        uploadBtn.disabled = false;
        uploadBtn.textContent = "📂 Choose Resume File";
        fileInput.value = "";
      }
    };

    // ── Candidate-info upload (second PDF) ──────────────────────────────
    // Upload an "input file" PDF (marketing template) containing fields the
    // resume doesn't have: PAN/Aadhar, EEO, behavioral, detailed pay, etc.
    // Parsed ONCE via Gemini and saved locally — fill-time uses zero API calls.
    const ciSection = el("div");
    css(ciSection, {
      background: "#f0fdf4", border: `1px dashed #86efac`,
      borderRadius: "10px", padding: "14px", marginBottom: "16px", textAlign: "center",
    });
    const ciTitle = el("p");
    css(ciTitle, { fontWeight: "700", fontSize: "14px", color: T.successText, margin: "0 0 4px" });
    const ciHint = el("p");
    css(ciHint, { fontSize: "11px", color: T.textMuted, margin: "0 0 10px", lineHeight: "1.4" });
    const ciFileInput = document.createElement("input");
    ciFileInput.type = "file";
    ciFileInput.accept = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    ciFileInput.style.display = "none";
    const ciUploadBtn = actionBtn("📋 Choose Candidate Info File");
    css(ciUploadBtn, { background: T.successBadge });
    ciUploadBtn.onmouseenter = () => { if (!ciUploadBtn.disabled) ciUploadBtn.style.background = "#15803d"; };
    ciUploadBtn.onmouseleave = () => { if (!ciUploadBtn.disabled) ciUploadBtn.style.background = T.successBadge; };
    ciUploadBtn.style.marginTop = "0";
    ciUploadBtn.onclick = () => ciFileInput.click();

    const ciClearBtn = document.createElement("button");
    ciClearBtn.textContent = "🗑 Clear & re-upload";
    css(ciClearBtn, {
      width: "100%", padding: "9px 0",
      background: "#ffffff", color: "#475569",
      border: "1px solid #cbd5e1", borderRadius: "7px",
      fontSize: "13px", fontWeight: "600",
      cursor: "pointer", display: "block", marginTop: "8px",
    });
    ciClearBtn.onmouseenter = () => { ciClearBtn.style.background = "#f1f5f9"; ciClearBtn.style.borderColor = "#94a3b8"; };
    ciClearBtn.onmouseleave = () => { ciClearBtn.style.background = "#ffffff"; ciClearBtn.style.borderColor = "#cbd5e1"; };
    ciClearBtn.onclick = async () => {
      await chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO_FILE", payload: null });
      await chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: null });
      candidateInfo = { customAnswers: [] };
      renderCiState(null);
    };

    const ciParseStatus = el("div"); ciParseStatus.style.marginTop = "10px";
    ciSection.append(ciTitle, ciHint, ciUploadBtn, ciClearBtn, ciFileInput, ciParseStatus);
    body.appendChild(ciSection);

    function renderCiState(savedFile: StoredResumeFile | null) {
      if (savedFile) {
        const sizeKB = Math.round(savedFile.base64.length * 0.75 / 1024);
        ciTitle.textContent = "✓ Candidate Info saved";
        ciTitle.style.color = T.successText;
        ciHint.textContent = `${savedFile.fileName} (${sizeKB} KB) — used for EEO, behavioral, identifier questions`;
        ciUploadBtn.style.display = "none";
        ciClearBtn.style.display = "block";
      } else {
        ciTitle.textContent = "📋 Upload Candidate Info File";
        ciTitle.style.color = T.successText;
        ciHint.textContent = "PDF, DOC, DOCX — Gemini extracts EEO/behavioral fields ONCE; auto-fill is API-free";
        ciUploadBtn.style.display = "block";
        ciClearBtn.style.display = "none";
      }
    }

    chrome.runtime.sendMessage({ type: "GET_CANDIDATE_INFO_FILE" }, (saved: StoredResumeFile | null) => {
      renderCiState(saved);
    });

    ciFileInput.onchange = async () => {
      const file = ciFileInput.files?.[0];
      if (!file) return;
      ciParseStatus.innerHTML = `<p style="color:${T.successText};font-size:12px;text-align:center">⏳ Saving & analysing candidate info with Gemini AI…</p>`;
      ciUploadBtn.disabled = true;
      ciUploadBtn.textContent = "Saving…";
      try {
        const base64 = await fileToBase64(file);
        const mimeType = file.type || "application/pdf";

        // Save first so file is preserved even if AI parse fails
        await chrome.runtime.sendMessage({
          type: "SAVE_CANDIDATE_INFO_FILE",
          payload: { base64, fileName: file.name, mimeType },
        });
        renderCiState({ base64, fileName: file.name, mimeType });

        ciUploadBtn.textContent = "Analysing…";
        // DOCX must be text-extracted client-side; PDF is sent to Gemini as-is.
        const precomputedText = (mimeType === DOCX_MIME || /\.docx$/i.test(file.name))
          ? await extractTextFromFile(base64, mimeType, file.name)
          : undefined;

        const aiResp = await chrome.runtime.sendMessage({
          type: "PARSE_CANDIDATE_INFO",
          payload: { fileData: base64, mimeType, fileName: file.name, precomputedText },
        }) as ParseCandidateInfoResponse | null;

        if (!aiResp || aiResp.error) {
          throw new Error(aiResp?.error || "Gemini did not return candidate info. Check your API key & network.");
        }
        const extracted = aiResp.info;
        const populatedCount = countPopulatedFields(extracted);
        if (populatedCount === 0) {
          throw new Error("Gemini analysed the file but extracted zero fields. Open chrome://extensions → service-worker DevTools and check the [FillR][Gemini] logs — the document may not contain identifiable fields, or the text extraction returned nothing.");
        }
        const summary = aiResp.summary;

        candidateInfo = {
          ...candidateInfo,
          ...extracted,
          customAnswers: candidateInfo.customAnswers ?? [],
        };
        // ── Programmatic merge: copy candidate-info → profile for overlapping fields ──
        profile = mergeCandidateInfoIntoProfile(profile, candidateInfo);
        await chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: candidateInfo });
        await chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });

        ciParseStatus.innerHTML = "";
        const summaryBox = el("div");
        css(summaryBox, {
          background: T.successBg, border: `1px solid #bbf7d0`,
          borderRadius: "8px", padding: "10px 12px", fontSize: "12px",
          color: T.successText, lineHeight: "1.7", whiteSpace: "pre-line", marginBottom: "8px",
        });
        summaryBox.textContent = (summary && summary !== "No fields extracted." ? summary + "\n" : "") + `🤖 Gemini extracted ${populatedCount} field${populatedCount === 1 ? "" : "s"}`;
        ciParseStatus.appendChild(summaryBox);

        // Re-render manual fields so all newly-filled values show up below
        renderManualFields();

        // Save is already complete (the two sendMessage calls above) — the
        // summary box is just confirmation, so collapse it after a beat. The
        // "✓ Candidate Info saved" card above remains as the persistent status.
        setTimeout(() => { ciParseStatus.innerHTML = ""; }, 2500);
      } catch (err) {
        ciParseStatus.innerHTML = `<p style="color:#dc2626;font-size:12px;text-align:center">${esc(String(err).replace("Error: ", ""))}</p>`;
      } finally {
        ciUploadBtn.disabled = false;
        ciUploadBtn.textContent = "📋 Choose Candidate Info File";
        ciFileInput.value = "";
      }
    };

    // ── Divider ──────────────────────────────────────────────────────────
    const divider = el("div");
    divider.innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px"><div style="flex:1;height:1px;background:${T.border}"></div><span style="color:${T.textMuted};font-size:11px;white-space:nowrap">or fill manually</span><div style="flex:1;height:1px;background:${T.border}"></div></div>`;
    body.appendChild(divider);

    // ── Manual fields ────────────────────────────────────────────────────
    const manualContainer = el("div");
    body.appendChild(manualContainer);

    // ── Custom Answers renderer ──────────────────────────────────────────
    function renderCustomAnswers() {
      const section = el("div");
      css(section, {
        background: "#f8fafc", border: `1px solid ${T.border}`,
        borderRadius: "10px", padding: "12px 14px", marginBottom: "16px",
      });

      // Header: title + "+ Add" button
      const headerRow = el("div");
      css(headerRow, { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" });
      const titleEl = el("div");
      titleEl.textContent = "⚡ Custom Answers";
      css(titleEl, { fontWeight: "700", fontSize: "13px", color: T.text });
      const addBtn = el("button") as HTMLButtonElement;
      addBtn.textContent = "+ Add";
      css(addBtn, {
        background: T.primaryLight, border: `1px solid #bfdbfe`,
        color: T.primary, fontSize: "11px", fontWeight: "700",
        padding: "3px 10px", borderRadius: "5px", cursor: "pointer",
      });
      addBtn.onmouseenter = () => { addBtn.style.background = T.primary; addBtn.style.color = "#fff"; };
      addBtn.onmouseleave = () => { addBtn.style.background = T.primaryLight; addBtn.style.color = T.primary; };
      headerRow.append(titleEl, addBtn);

      const hint = el("p");
      hint.textContent = "Pre-save answers for questions that repeat across every application (disability, veteran status, etc.). The keyword is matched against field labels — no AI needed.";
      css(hint, { fontSize: "11px", color: T.textMuted, lineHeight: "1.5", margin: "0 0 10px" });

      section.append(headerRow, hint);

      const listEl = el("div");
      section.appendChild(listEl);

      if (!profile.customAnswers) profile.customAnswers = [];

      // Track which indices are currently in edit mode (new blank rows always start editing)
      const editingSet = new Set<number>();

      const SUGGESTIONS: { keyword: string; value: string }[] = [
        { keyword: "disability",       value: "I prefer not to answer" },
        { keyword: "veteran status",   value: "I am not a protected veteran" },
        { keyword: "gender",           value: "I prefer not to answer" },
        { keyword: "race",             value: "I choose not to self-identify" },
        { keyword: "ethnicity",        value: "I choose not to self-identify" },
        { keyword: "criminal",         value: "No" },
        { keyword: "convicted",        value: "No" },
        { keyword: "heard about us",   value: "LinkedIn" },
        { keyword: "drug test",        value: "Yes" },
        { keyword: "background check", value: "Yes" },
      ];

      function saveCustomAnswers() {
        chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });
      }

      function renderRows() {
        listEl.innerHTML = "";
        const answers = profile.customAnswers ?? [];

        // ── Empty state: suggestion chips ──────────────────────────────────
        if (answers.length === 0) {
          const suggBox = el("div"); css(suggBox, { marginBottom: "4px" });
          const suggHint = el("p");
          suggHint.textContent = "Suggestions — click to add:";
          css(suggHint, { fontSize: "10px", color: T.textMuted, margin: "0 0 6px", textTransform: "uppercase", letterSpacing: "0.04em" });
          suggBox.appendChild(suggHint);
          const chipsWrap = el("div"); css(chipsWrap, { display: "flex", flexWrap: "wrap", gap: "5px" });
          for (const s of SUGGESTIONS) {
            const chip = el("button") as HTMLButtonElement;
            chip.textContent = s.keyword;
            css(chip, {
              background: T.primaryLight, border: `1px solid #bfdbfe`,
              color: T.primary, fontSize: "10px", padding: "2px 8px",
              borderRadius: "10px", cursor: "pointer",
            });
            chip.onclick = () => {
              if (!profile.customAnswers) profile.customAnswers = [];
              profile.customAnswers.push({ id: genId(), keyword: s.keyword, value: s.value });
              // Suggestion chips go straight to view mode (already complete)
              renderRows();
              saveCustomAnswers();
            };
            chipsWrap.appendChild(chip);
          }
          suggBox.appendChild(chipsWrap);
          listEl.appendChild(suggBox);
          return;
        }

        // ── Render each entry ──────────────────────────────────────────────
        for (let i = 0; i < answers.length; i++) {
          const ca = answers[i];
          const isFilled = ca.keyword.trim() && ca.value.trim();
          const isEditing = editingSet.has(i) || !isFilled;

          if (isEditing) {
            // ── EDIT MODE: two input fields + ✓ confirm + × delete ──────────
            const row = el("div");
            css(row, { display: "flex", gap: "6px", alignItems: "center", marginBottom: "6px" });

            const kwInp = document.createElement("input");
            kwInp.type = "text"; kwInp.placeholder = "keyword in question"; kwInp.value = ca.keyword;
            css(kwInp, {
              flex: "1", padding: "5px 7px", boxSizing: "border-box",
              background: T.bg, border: `1px solid ${T.inputBorder}`,
              borderRadius: "5px", color: T.text, fontSize: "11px",
              outline: "none", fontFamily: "inherit",
            });
            kwInp.oninput = () => { if (profile.customAnswers) profile.customAnswers[i].keyword = kwInp.value; };

            const valInp = document.createElement("input");
            valInp.type = "text"; valInp.placeholder = "your answer"; valInp.value = ca.value;
            css(valInp, {
              flex: "1.2", padding: "5px 7px", boxSizing: "border-box",
              background: T.bg, border: `1px solid ${T.inputBorder}`,
              borderRadius: "5px", color: T.text, fontSize: "11px",
              outline: "none", fontFamily: "inherit",
            });
            valInp.oninput = () => { if (profile.customAnswers) profile.customAnswers[i].value = valInp.value; };

            // ✓ confirm button — switches row to view mode if both fields filled
            const confirmBtn = el("button") as HTMLButtonElement;
            confirmBtn.textContent = "✓";
            css(confirmBtn, {
              background: "#16a34a", border: "none", color: "#fff",
              fontSize: "13px", fontWeight: "700", width: "24px", height: "24px",
              borderRadius: "5px", cursor: "pointer", flexShrink: "0", lineHeight: "1",
            });
            confirmBtn.title = "Save this answer";
            confirmBtn.onclick = () => {
              // Sync latest typed values before saving
              if (profile.customAnswers) {
                profile.customAnswers[i].keyword = kwInp.value.trim();
                profile.customAnswers[i].value   = valInp.value.trim();
              }
              if (!kwInp.value.trim() || !valInp.value.trim()) {
                kwInp.style.borderColor = "#dc2626";
                valInp.style.borderColor = !valInp.value.trim() ? "#dc2626" : T.inputBorder;
                return;
              }
              editingSet.delete(i);
              saveCustomAnswers();
              renderRows();
            };

            // × delete button
            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, {
              background: "transparent", border: "none",
              color: "#94a3b8", fontSize: "16px", fontWeight: "700",
              cursor: "pointer", padding: "0 2px", lineHeight: "1", flexShrink: "0",
            });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (profile.customAnswers) { profile.customAnswers.splice(i, 1); editingSet.delete(i); }
              renderRows(); saveCustomAnswers();
            };

            row.append(kwInp, valInp, confirmBtn, delBtn);
            listEl.appendChild(row);

            // Auto-focus keyword input for the newest row
            if (i === answers.length - 1) setTimeout(() => kwInp.focus(), 0);

          } else {
            // ── VIEW MODE: profile-field style (label on top, value box below) ──
            const wrap = el("div");
            css(wrap, { marginBottom: "10px" });

            // Top row: uppercase label + action buttons
            const labelRow = el("div");
            css(labelRow, { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "3px" });

            const lbl = el("span");
            lbl.textContent = ca.keyword.toUpperCase();
            css(lbl, { fontSize: "10px", color: T.textMuted, fontWeight: "600", letterSpacing: "0.05em" });

            const btnGroup = el("div");
            css(btnGroup, { display: "flex", gap: "2px", alignItems: "center" });

            const editBtn = el("button") as HTMLButtonElement;
            editBtn.textContent = "✏";
            css(editBtn, {
              background: "transparent", border: "none",
              color: "#94a3b8", fontSize: "11px", cursor: "pointer",
              padding: "0 3px", lineHeight: "1",
            });
            editBtn.title = "Edit";
            editBtn.onmouseenter = () => { editBtn.style.color = T.primary; };
            editBtn.onmouseleave = () => { editBtn.style.color = "#94a3b8"; };
            editBtn.onclick = () => { editingSet.add(i); renderRows(); };

            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, {
              background: "transparent", border: "none",
              color: "#94a3b8", fontSize: "14px", fontWeight: "700",
              cursor: "pointer", padding: "0 2px", lineHeight: "1",
            });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (profile.customAnswers) { profile.customAnswers.splice(i, 1); editingSet.delete(i); }
              renderRows(); saveCustomAnswers();
            };

            btnGroup.append(editBtn, delBtn);
            labelRow.append(lbl, btnGroup);

            // Value box — read-only input matching profile field style
            const valueBox = document.createElement("input");
            valueBox.type = "text";
            valueBox.value = ca.value;
            valueBox.readOnly = true;
            css(valueBox, {
              width: "100%", padding: "6px 8px", boxSizing: "border-box",
              background: T.inputBg, border: `1px solid ${T.inputBorder}`,
              borderRadius: "6px", color: T.text, fontSize: "13px",
              outline: "none", fontFamily: "inherit", cursor: "default",
            });

            wrap.append(labelRow, valueBox);
            listEl.appendChild(wrap);
          }
        }
      }

      // "+ Add" opens a new blank row in edit mode
      addBtn.onclick = () => {
        if (!profile.customAnswers) profile.customAnswers = [];
        const newIdx = profile.customAnswers.length;
        profile.customAnswers.push({ id: genId(), keyword: "", value: "" });
        editingSet.add(newIdx);
        renderRows();
      };

      renderRows();
      body.appendChild(section);
    }

    function renderManualFields() {
      manualContainer.innerHTML = "";

      // ── Field metadata ──────────────────────────────────────────────────
      // PROFILE_FIELDS = identity / contact / work-history fields populated
      // by the resume parser (or typed manually).
      //
      // CANDIDATE_FIELDS = demographics, consents, identifiers, pay — usually
      // populated by the candidate-info file parser. NOTE: this list
      // intentionally excludes the four keys that overlap with UserProfile
      // (visaStatus, requiresSponsorship, willingToRelocate, noticePeriod).
      // Those render exactly once via PROFILE_FIELDS; the input handler
      // mirrors edits to candidateInfo too so the auto-fill matcher (which
      // checks both stores) keeps finding the value.
      const PROFILE_FIELDS: { key: keyof UserProfile; label: string; type?: string }[] = [
        { key: "firstName",         label: "First Name" },
        { key: "lastName",          label: "Last Name" },
        { key: "email",             label: "Email",            type: "email" },
        { key: "phone",             label: "Phone",            type: "tel" },
        { key: "city",              label: "City" },
        { key: "state",             label: "State" },
        { key: "country",           label: "Country" },
        { key: "zipCode",           label: "Zip Code" },
        { key: "linkedinUrl",       label: "LinkedIn URL",     type: "url" },
        { key: "portfolioUrl",      label: "Portfolio URL",    type: "url" },
        { key: "yearsOfExperience", label: "Years of Experience", type: "number" },
        { key: "currentJobTitle",   label: "Current Job Title" },
        { key: "currentCompany",    label: "Current Company" },
        { key: "highestDegree",     label: "Highest Degree" },
        { key: "fieldOfStudy",      label: "Field of Study" },
        { key: "universityName",    label: "University" },
        { key: "graduationYear",    label: "Graduation Year",  type: "number" },
        // visaStatus row intentionally hidden from the manual UI — value is
        // still parsed by Gemini and used by Auto-Fill when forms ask for it.
        { key: "requiresSponsorship", label: "Requires Sponsorship (yes/no)" },
        { key: "workAuthorization",   label: "Legally Authorized to Work (yes/no)" },
        { key: "willingToRelocate",   label: "Willing to Relocate (yes/no)" },
        { key: "noticePeriod",        label: "Notice Period / Available to Join" },
        { key: "expectedSalary",      label: "Expected Salary (digits only)" },
        { key: "hasRelativesInCompany",   label: "Relatives in Company (yes/no)" },
        { key: "workSchedulePreference",  label: "Work Schedule Preference" },
        { key: "summary",             label: "Summary / Cover Letter", type: "textarea" },
      ];

      const CANDIDATE_FIELDS: { key: keyof CandidateInfo; label: string }[] = [
        { key: "dateOfBirth",            label: "Date of Birth" },
        { key: "panNumber",              label: "PAN Number" },
        { key: "aadharNumber",           label: "Aadhar Number" },
        { key: "driversLicenseNumber",   label: "Driver's License" },
        { key: "currentPay",             label: "Current Pay (CTC)" },
        { key: "currentPayBonus",        label: "Current Pay Bonus" },
        { key: "expectedPayMin",         label: "Expected Pay (Min)" },
        { key: "expectedPayMax",         label: "Expected Pay (Max)" },
        { key: "jobProfile",             label: "Job Profile" },
        { key: "preferredLocation",      label: "Preferred Location" },
        { key: "legallyAuthorizedToWork",label: "Legally Authorized to Work (Candidate Info)" },
        { key: "gender",                 label: "Gender" },
        { key: "pronouns",               label: "Pronouns" },
        { key: "sexualOrientation",      label: "Sexual Orientation" },
        { key: "disability",             label: "Disability" },
        { key: "veteranStatus",          label: "Veteran Status" },
        { key: "race",                   label: "Race" },
        { key: "ethnicity",              label: "Ethnicity" },
        { key: "hispanicOrLatino",       label: "Hispanic or Latino" },
        // The following candidate-info rows are intentionally NOT shown as
        // editable UI rows. Their values are still parsed by Gemini from the
        // candidate-info file and used by Auto-Fill at fill time:
        //   - drugTestConsent
        //   - backgroundCheckConsent
        //   - hasCriminalRecord
        //   - convictedOfFelony
        //   - relativesAtCompany
        //   - previouslyEmployed
        //   - workSchedule
        { key: "is18OrOlder",            label: "18 or Older (yes/no)" },
        { key: "willingToWorkShifts",    label: "Willing to Work Shifts (yes/no)" },
        { key: "willingToTravel",        label: "Willing to Travel (yes/no)" },
        { key: "howHeardAboutUs",        label: "How Heard About Us" },
        { key: "referrerName",           label: "Referrer Name" },
      ];

      // Keys present on BOTH UserProfile and CandidateInfo. Profile owns
      // the UI; writes mirror to candidateInfo to keep the auto-fill
      // matcher's existing two-store lookup working unchanged.
      const DUPLICATED_KEYS: readonly string[] = [
        "visaStatus", "requiresSponsorship", "willingToRelocate", "noticePeriod",
      ];

      // One-way sync at render time: if the candidate-info file populated a
      // duplicate key but profile is still empty, lift the value over so
      // the consolidated input displays it.
      for (const key of DUPLICATED_KEYS) {
        const pv = (profile as unknown as Record<string, string>)[key] ?? "";
        const cv = (candidateInfo as unknown as Record<string, unknown>)[key];
        if (!pv && typeof cv === "string" && cv.trim()) {
          (profile as unknown as Record<string, string>)[key] = cv;
        }
      }

      // "Has a non-empty value" predicates — used to bucket each field into
      // either the "from your resume / candidate info" sections (with data)
      // or the "fill manually" section (still empty).
      const profileHasValue = (key: string): boolean => {
        const v = (profile as unknown as Record<string, unknown>)[key];
        if (Array.isArray(v)) return v.length > 0;
        return typeof v === "string" && v.trim().length > 0;
      };
      const candidateHasValue = (key: string): boolean => {
        const v = (candidateInfo as unknown as Record<string, unknown>)[key];
        if (Array.isArray(v)) return v.length > 0;
        return typeof v === "string" && v.trim().length > 0;
      };

      // ── Render helpers ──────────────────────────────────────────────────
      const appendSectionHeader = (title: string, hint?: string, color = T.primary) => {
        const header = el("div");
        css(header, {
          fontWeight: "700", fontSize: "12px", color,
          margin: "16px 0 4px", paddingTop: "12px",
          borderTop: `1px solid ${T.border}`,
        });
        header.textContent = title;
        manualContainer.appendChild(header);
        if (hint) {
          const h = el("p");
          h.textContent = hint;
          css(h, { fontSize: "10px", color: T.textMuted, margin: "0 0 10px", lineHeight: "1.5" });
          manualContainer.appendChild(h);
        }
      };

      const appendProfileInput = ({ key, label, type }: { key: keyof UserProfile; label: string; type?: string }) => {
        const row = el("div"); row.style.marginBottom = "10px";
        const lbl = el("label"); lbl.textContent = label;
        css(lbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
        row.appendChild(lbl);

        let input: HTMLInputElement | HTMLTextAreaElement;
        if (type === "textarea") {
          input = document.createElement("textarea");
          css(input, { minHeight: "60px", resize: "vertical" });
        } else {
          input = document.createElement("input");
          (input as HTMLInputElement).type = type ?? "text";
        }
        css(input, {
          width: "100%", padding: "6px 8px", boxSizing: "border-box",
          background: T.inputBg, border: `1px solid ${T.inputBorder}`,
          borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit",
        });
        input.value = (profile[key] as string) ?? "";
        input.oninput = () => {
          (profile as Record<string, string>)[key] = input.value;
          // Mirror to candidateInfo for the four duplicate keys so any
          // matcher that reads from candidateInfo still sees the value.
          if (DUPLICATED_KEYS.includes(key as string)) {
            (candidateInfo as Record<string, unknown>)[key as string] = input.value;
          }
        };
        row.appendChild(input);
        manualContainer.appendChild(row);
      };

      const appendCandidateInput = ({ key, label }: { key: keyof CandidateInfo; label: string }) => {
        const row = el("div"); row.style.marginBottom = "10px";
        const lbl = el("label"); lbl.textContent = label;
        css(lbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
        row.appendChild(lbl);
        const input = document.createElement("input");
        input.type = "text";
        css(input, {
          width: "100%", padding: "6px 8px", boxSizing: "border-box",
          background: T.inputBg, border: `1px solid ${T.inputBorder}`,
          borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit",
        });
        const v = candidateInfo[key];
        input.value = Array.isArray(v) ? v.join(", ") : ((v as string) ?? "");
        input.oninput = () => {
          (candidateInfo as Record<string, unknown>)[key] = input.value;
        };
        row.appendChild(input);
        manualContainer.appendChild(row);
      };

      // ── Partition fields by filled-ness ────────────────────────────────
      const filledProfile   = PROFILE_FIELDS.filter(f => profileHasValue(f.key));
      const emptyProfile    = PROFILE_FIELDS.filter(f => !profileHasValue(f.key));
      const filledCandidate = CANDIDATE_FIELDS.filter(f => candidateHasValue(f.key));
      const emptyCandidate  = CANDIDATE_FIELDS.filter(f => !candidateHasValue(f.key));

      const anyResumeData =
        filledProfile.length > 0 ||
        (profile.skills?.length ?? 0) > 0 ||
        (profile.workExperiences?.length ?? 0) > 0 ||
        (profile.educationHistory?.length ?? 0) > 0;

      // ── Section 1: From your resume (only filled profile-side data) ────
      if (anyResumeData) {
        appendSectionHeader("📄 From your resume", "Values extracted from your uploaded resume (or already filled).");
        filledProfile.forEach(appendProfileInput);

        if (profile.skills?.length) {
          const skillsRow = el("div"); skillsRow.style.marginBottom = "14px";
          const skillsLbl = el("label"); skillsLbl.textContent = "Skills";
          css(skillsLbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "6px", textTransform: "uppercase", letterSpacing: "0.05em" });
          const tags = el("div"); css(tags, { display: "flex", flexWrap: "wrap", gap: "4px" });
          profile.skills.slice(0, 20).forEach((s) => {
            const tag = el("span"); tag.textContent = s;
            css(tag, { background: T.tagBg, color: T.tagText, padding: "2px 8px", borderRadius: "10px", fontSize: "11px" });
            tags.appendChild(tag);
          });
          skillsRow.append(skillsLbl, tags);
          manualContainer.appendChild(skillsRow);
        }

        if (profile.workExperiences?.length) {
          renderReadOnlyList(manualContainer, "Work Experience", profile.workExperiences.map((w: WorkExperience) =>
            `${w.title} at ${w.company} (${w.startDate} – ${w.endDate})`
          ));
        }

        if (profile.educationHistory?.length) {
          renderReadOnlyList(manualContainer, "Education", profile.educationHistory.map((e: EducationEntry) =>
            `${e.degree} in ${e.field} — ${e.institution} (${e.graduationYear})`
          ));
        }
      }

      // ── Section 2: From your candidate info (only filled CI data) ──────
      if (filledCandidate.length > 0) {
        appendSectionHeader("📋 From your candidate info", "Values extracted from your input file (or already filled).", T.successText);
        filledCandidate.forEach(appendCandidateInput);
      }

      // ── Section 3: Fill manually (every empty field, no duplicates) ────
      const totalEmpty = emptyProfile.length + emptyCandidate.length;
      if (totalEmpty > 0) {
        appendSectionHeader("✏️ Fill manually", "Not extracted yet — fill these in to improve auto-fill coverage.", T.warnText);
        emptyProfile.forEach(appendProfileInput);
        emptyCandidate.forEach(appendCandidateInput);
      }

      // ── Candidate-info Custom Answers (separate from profile customAnswers) ─
      // Same "+ Add Section" UX, but the answers are stored on candidateInfo so
      // they live with the input file rather than the resume profile.
      if (!candidateInfo.customAnswers) candidateInfo.customAnswers = [];
      const ciCaEditing = new Set<number>();

      function renderCiCustomRows() {
        manualContainer.querySelectorAll("[data-ci-ca-row]").forEach(n => n.remove());
        manualContainer.querySelectorAll("[data-ci-ca-add]").forEach(n => n.remove());

        const arr = candidateInfo.customAnswers ?? [];

        arr.forEach((ca, i) => {
          const isEditing = ciCaEditing.has(i) || !ca.keyword.trim() || !ca.value.trim();
          const wrap = el("div");
          wrap.setAttribute("data-ci-ca-row", String(i));
          wrap.style.marginBottom = "10px";

          if (isEditing) {
            const kwLbl = el("label"); kwLbl.textContent = "Question keyword";
            css(kwLbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
            const kwInp = document.createElement("input");
            kwInp.type = "text"; kwInp.placeholder = "e.g. travel availability"; kwInp.value = ca.keyword;
            css(kwInp, { width: "100%", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit", marginBottom: "8px" });
            kwInp.oninput = () => {
              if (candidateInfo.customAnswers) candidateInfo.customAnswers[i].keyword = kwInp.value;
              kwInp.style.borderColor = T.inputBorder;
            };

            const valLbl = el("label"); valLbl.textContent = "Your answer";
            css(valLbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
            const answerRow = el("div");
            css(answerRow, { display: "flex", gap: "6px", alignItems: "center" });
            const valInp = document.createElement("input");
            valInp.type = "text"; valInp.placeholder = "e.g. yes, up to 30%"; valInp.value = ca.value;
            css(valInp, { flex: "1", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit" });
            valInp.oninput = () => {
              if (candidateInfo.customAnswers) candidateInfo.customAnswers[i].value = valInp.value;
              valInp.style.borderColor = T.inputBorder;
            };

            const confirmBtn = el("button") as HTMLButtonElement;
            confirmBtn.textContent = "✓";
            css(confirmBtn, { background: "#16a34a", border: "none", color: "#fff", fontSize: "14px", fontWeight: "700", width: "34px", height: "34px", borderRadius: "6px", cursor: "pointer", flexShrink: "0" });
            confirmBtn.onclick = () => {
              const kw = kwInp.value.trim(), val = valInp.value.trim();
              if (!kw)  { kwInp.style.borderColor = "#dc2626"; kwInp.focus(); return; }
              if (!val) { valInp.style.borderColor = "#dc2626"; valInp.focus(); return; }
              if (candidateInfo.customAnswers) {
                candidateInfo.customAnswers[i].keyword = kw;
                candidateInfo.customAnswers[i].value   = val;
              }
              ciCaEditing.delete(i);
              chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: candidateInfo });
              renderCiCustomRows();
            };

            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "18px", fontWeight: "700", cursor: "pointer", padding: "0 2px", lineHeight: "1", flexShrink: "0" });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (candidateInfo.customAnswers) { candidateInfo.customAnswers.splice(i, 1); ciCaEditing.delete(i); }
              chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: candidateInfo });
              renderCiCustomRows();
            };

            answerRow.append(valInp, confirmBtn, delBtn);
            wrap.append(kwLbl, kwInp, valLbl, answerRow);
            setTimeout(() => kwInp.focus(), 0);
          } else {
            const labelRow = el("div");
            css(labelRow, { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "3px" });
            const lbl = el("label"); lbl.textContent = ca.keyword.toUpperCase();
            css(lbl, { fontSize: "10px", color: T.textMuted, fontWeight: "600", letterSpacing: "0.05em", textTransform: "uppercase" });
            const btnGrp = el("div"); css(btnGrp, { display: "flex", gap: "2px" });
            const editBtn = el("button") as HTMLButtonElement;
            editBtn.textContent = "✏";
            css(editBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "11px", cursor: "pointer", padding: "0 3px" });
            editBtn.onmouseenter = () => { editBtn.style.color = T.primary; };
            editBtn.onmouseleave = () => { editBtn.style.color = "#94a3b8"; };
            editBtn.onclick = () => { ciCaEditing.add(i); renderCiCustomRows(); };
            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "14px", fontWeight: "700", cursor: "pointer", padding: "0 2px" });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (candidateInfo.customAnswers) { candidateInfo.customAnswers.splice(i, 1); ciCaEditing.delete(i); }
              chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: candidateInfo });
              renderCiCustomRows();
            };
            btnGrp.append(editBtn, delBtn);
            labelRow.append(lbl, btnGrp);
            const valBox = document.createElement("input");
            valBox.type = "text"; valBox.value = ca.value; valBox.readOnly = true;
            css(valBox, { width: "100%", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit", cursor: "default" });
            wrap.append(labelRow, valBox);
          }
          manualContainer.insertBefore(wrap, manualContainer.querySelector("[data-save-btn]"));
        });

        const addSecBtn = el("button") as HTMLButtonElement;
        addSecBtn.setAttribute("data-ci-ca-add", "1");
        addSecBtn.textContent = "+ Add Section (Candidate Info)";
        css(addSecBtn, {
          width: "100%", padding: "8px 0",
          background: T.bg, border: `1px dashed ${T.inputBorder}`,
          borderRadius: "7px", color: T.textMuted,
          fontSize: "12px", fontWeight: "600", cursor: "pointer",
          marginBottom: "12px",
        });
        addSecBtn.onmouseenter = () => { addSecBtn.style.borderColor = T.successBadge; addSecBtn.style.color = T.successBadge; };
        addSecBtn.onmouseleave = () => { addSecBtn.style.borderColor = T.inputBorder; addSecBtn.style.color = T.textMuted; };
        addSecBtn.onclick = () => {
          if (!candidateInfo.customAnswers) candidateInfo.customAnswers = [];
          const idx = candidateInfo.customAnswers.length;
          candidateInfo.customAnswers.push({ id: genId(), keyword: "", value: "" });
          ciCaEditing.add(idx);
          renderCiCustomRows();
        };
        manualContainer.insertBefore(addSecBtn, manualContainer.querySelector("[data-save-btn]"));
      }

      // ── Profile Custom answer fields (kept from before — separate storage) ─
      if (!profile.customAnswers) profile.customAnswers = [];

      // Track which custom-answer indices are in edit mode
      const caEditing = new Set<number>();

      function renderCustomRows() {
        // Remove old custom rows and the add-button (re-render them fresh)
        manualContainer.querySelectorAll("[data-ca-row]").forEach(n => n.remove());
        manualContainer.querySelectorAll("[data-ca-add]").forEach(n => n.remove());

        const answers = profile.customAnswers ?? [];

        answers.forEach((ca, i) => {
          const isEditing = caEditing.has(i) || !ca.keyword.trim() || !ca.value.trim();
          const wrap = el("div");
          wrap.setAttribute("data-ca-row", String(i));
          wrap.style.marginBottom = "10px";

          if (isEditing) {
            // ── Edit mode: stacked like profile fields + action row ──────────
            // Row 1: Question keyword
            const kwLbl = el("label"); kwLbl.textContent = "Question keyword";
            css(kwLbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
            const kwInp = document.createElement("input");
            kwInp.type = "text"; kwInp.placeholder = "e.g. disability"; kwInp.value = ca.keyword;
            css(kwInp, { width: "100%", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit", marginBottom: "8px" });
            kwInp.oninput = () => {
              if (profile.customAnswers) profile.customAnswers[i].keyword = kwInp.value;
              kwInp.style.borderColor = T.inputBorder;
            };

            // Row 2: Your answer
            const valLbl = el("label"); valLbl.textContent = "Your answer";
            css(valLbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });

            // Answer input + ✓ + × in one row
            const answerRow = el("div");
            css(answerRow, { display: "flex", gap: "6px", alignItems: "center" });

            const valInp = document.createElement("input");
            valInp.type = "text"; valInp.placeholder = "e.g. I prefer not to answer"; valInp.value = ca.value;
            css(valInp, { flex: "1", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit" });
            valInp.oninput = () => {
              if (profile.customAnswers) profile.customAnswers[i].value = valInp.value;
              valInp.style.borderColor = T.inputBorder;
            };

            // ✓ confirm — only active when both fields are filled
            const confirmBtn = el("button") as HTMLButtonElement;
            confirmBtn.textContent = "✓";
            css(confirmBtn, { background: "#16a34a", border: "none", color: "#fff", fontSize: "14px", fontWeight: "700", width: "34px", height: "34px", borderRadius: "6px", cursor: "pointer", flexShrink: "0" });
            confirmBtn.title = "Save this section";
            confirmBtn.onclick = () => {
              const kw = kwInp.value.trim();
              const val = valInp.value.trim();
              if (!kw)  { kwInp.style.borderColor  = "#dc2626"; kwInp.focus();  return; }
              if (!val) { valInp.style.borderColor = "#dc2626"; valInp.focus(); return; }
              if (profile.customAnswers) {
                profile.customAnswers[i].keyword = kw;
                profile.customAnswers[i].value   = val;
              }
              caEditing.delete(i);
              chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });
              renderCustomRows();
            };

            // × delete
            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "18px", fontWeight: "700", cursor: "pointer", padding: "0 2px", lineHeight: "1", flexShrink: "0" });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (profile.customAnswers) { profile.customAnswers.splice(i, 1); caEditing.delete(i); }
              chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });
              renderCustomRows();
            };

            answerRow.append(valInp, confirmBtn, delBtn);
            wrap.append(kwLbl, kwInp, valLbl, answerRow);
            setTimeout(() => kwInp.focus(), 0);

          } else {
            // ── View mode: exactly like a profile field ──────────────────────
            const labelRow = el("div");
            css(labelRow, { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "3px" });

            const lbl = el("label"); lbl.textContent = ca.keyword.toUpperCase();
            css(lbl, { fontSize: "10px", color: T.textMuted, fontWeight: "600", letterSpacing: "0.05em", textTransform: "uppercase" });

            const btnGrp = el("div"); css(btnGrp, { display: "flex", gap: "2px" });

            const editBtn = el("button") as HTMLButtonElement;
            editBtn.textContent = "✏";
            css(editBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "11px", cursor: "pointer", padding: "0 3px" });
            editBtn.title = "Edit";
            editBtn.onmouseenter = () => { editBtn.style.color = T.primary; };
            editBtn.onmouseleave = () => { editBtn.style.color = "#94a3b8"; };
            editBtn.onclick = () => { caEditing.add(i); renderCustomRows(); };

            const delBtn = el("button") as HTMLButtonElement;
            delBtn.textContent = "×";
            css(delBtn, { background: "transparent", border: "none", color: "#94a3b8", fontSize: "14px", fontWeight: "700", cursor: "pointer", padding: "0 2px" });
            delBtn.onmouseenter = () => { delBtn.style.color = "#dc2626"; };
            delBtn.onmouseleave = () => { delBtn.style.color = "#94a3b8"; };
            delBtn.onclick = () => {
              if (profile.customAnswers) { profile.customAnswers.splice(i, 1); caEditing.delete(i); }
              chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });
              renderCustomRows();
            };

            btnGrp.append(editBtn, delBtn);
            labelRow.append(lbl, btnGrp);

            const valueBox = document.createElement("input");
            valueBox.type = "text"; valueBox.value = ca.value; valueBox.readOnly = true;
            css(valueBox, { width: "100%", padding: "6px 8px", boxSizing: "border-box", background: T.inputBg, border: `1px solid ${T.inputBorder}`, borderRadius: "6px", color: T.text, fontSize: "13px", outline: "none", fontFamily: "inherit", cursor: "default" });

            wrap.append(labelRow, valueBox);
          }

          // Insert before the Save Profile button
          manualContainer.insertBefore(wrap, manualContainer.querySelector("[data-save-btn]"));
        });

        // "+ Add Section" button — always rendered after all custom rows
        const addSecBtn = el("button") as HTMLButtonElement;
        addSecBtn.setAttribute("data-ca-add", "1");
        addSecBtn.textContent = "+ Add Section";
        css(addSecBtn, {
          width: "100%", padding: "8px 0",
          background: T.bg, border: `1px dashed ${T.inputBorder}`,
          borderRadius: "7px", color: T.textMuted,
          fontSize: "12px", fontWeight: "600", cursor: "pointer",
          marginBottom: "12px",
        });
        addSecBtn.onmouseenter = () => { addSecBtn.style.borderColor = T.primary; addSecBtn.style.color = T.primary; };
        addSecBtn.onmouseleave = () => { addSecBtn.style.borderColor = T.inputBorder; addSecBtn.style.color = T.textMuted; };
        addSecBtn.onclick = () => {
          if (!profile.customAnswers) profile.customAnswers = [];
          const newIdx = profile.customAnswers.length;
          profile.customAnswers.push({ id: genId(), keyword: "", value: "" });
          caEditing.add(newIdx);
          renderCustomRows();
        };
        manualContainer.insertBefore(addSecBtn, manualContainer.querySelector("[data-save-btn]"));
      }

      // ── Admin / Mandatory questions (from questions.json on GitHub) ────
      // Rendered at the very bottom of manual fields, BEFORE the Save button.
      // No heading, no description — each question shows exactly like any
      // other profile field (uppercase label + input box).
      for (const q of adminQuestions) {
        const row = el("div");
        row.style.marginBottom = "10px";

        const lbl = el("label");
        lbl.textContent = (q.display_label || q.keyword).toUpperCase();
        css(lbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "3px", textTransform: "uppercase", letterSpacing: "0.05em" });
        row.appendChild(lbl);

        const input = document.createElement("input");
        input.type = "text";
        input.value = adminAnswers[q.keyword] ?? "";
        css(input, {
          width: "100%", padding: "6px 8px", boxSizing: "border-box",
          background: T.inputBg, border: `1px solid ${T.inputBorder}`,
          borderRadius: "6px", color: T.text, fontSize: "13px",
          outline: "none", fontFamily: "inherit",
        });
        input.oninput = () => { adminAnswers[q.keyword] = input.value; };
        input.onblur  = () => { saveAdminAnswers(adminAnswers); };
        row.appendChild(input);
        manualContainer.appendChild(row);
      }

      const saveBtn = actionBtn("Save Profile");
      saveBtn.setAttribute("data-save-btn", "1");
      const toast = el("p");
      css(toast, { textAlign: "center", fontSize: "12px", color: T.successText, margin: "4px 0 0", minHeight: "20px" });
      saveBtn.onclick = () => {
        chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: profile });
        chrome.runtime.sendMessage({ type: "SAVE_CANDIDATE_INFO", payload: candidateInfo });
        saveAdminAnswers(adminAnswers).then(() => {
          toast.textContent = "✓ Profile & info saved";
          setTimeout(() => { toast.textContent = ""; }, 2000);
        });
      };
      manualContainer.append(saveBtn, toast);

      // Render custom answer rows AFTER Save button is in DOM
      renderCiCustomRows();
      renderCustomRows();
    }

    renderManualFields();
  }

  // ── SETTINGS TAB ─────────────────────────────────────────────────────────────
  function renderSettings() {
    const body = settingsBody;

    // ── Section helper ──────────────────────────────────────────────────────
    function section(titleText: string): HTMLElement {
      const wrap = el("div");
      css(wrap, { marginBottom: "16px", border: `1px solid ${T.border}`, borderRadius: "10px", overflow: "hidden" });
      const hdr = el("div");
      css(hdr, { background: T.headerBg, padding: "10px 12px", fontSize: "11px", fontWeight: "700",
        color: T.textMuted, textTransform: "uppercase", letterSpacing: "0.07em" });
      hdr.textContent = titleText;
      wrap.appendChild(hdr);
      const content = el("div");
      css(content, { padding: "12px" });
      wrap.appendChild(content);
      body.appendChild(wrap);
      return content;
    }

    // ── 1. Privacy Shield ───────────────────────────────────────────────────
    const privacySection = section("🔒 Privacy Shield");

    const shieldRows: [string, string, "local" | "external" | "none"][] = [
      ["Profile & resume data", "Your device only", "local"],
      ["Form auto-fill logic", "Runs locally in browser", "local"],
      ["AI resume parsing", "Your key → Google Gemini only", "external"],
      ["AI chat answers", "Your key → Google Gemini only", "external"],
      ["Any analytics / tracking", "None — zero telemetry", "none"],
      ["Data sold to third parties", "Never", "none"],
    ];

    const table = el("div");
    css(table, { display: "flex", flexDirection: "column", gap: "6px" });
    for (const [feature, dest, kind] of shieldRows) {
      const row = el("div");
      css(row, { display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "6px 8px", borderRadius: "6px",
        background: kind === "local" ? "#f0fdf4" : kind === "none" ? "#f0fdf4" : "#fffbeb" });
      const featureEl = el("span");
      featureEl.textContent = feature;
      css(featureEl, { fontSize: "12px", color: T.text });
      const destEl = el("span");
      destEl.textContent = (kind === "local" ? "✅ " : kind === "none" ? "✅ " : "⚡ ") + dest;
      css(destEl, { fontSize: "11px", fontWeight: "600",
        color: kind === "external" ? "#b45309" : "#15803d" });
      row.append(featureEl, destEl);
      table.appendChild(row);
    }
    privacySection.appendChild(table);

    const note = el("p");
    note.textContent = "AI features only run when you click them and use YOUR OWN Gemini key. Your resume text is sent directly from your browser to Google — it never passes through any server we control.";
    css(note, { fontSize: "11px", color: T.textMuted, lineHeight: "1.6", margin: "10px 0 0" });
    privacySection.appendChild(note);

    // ── 2. Gemini API Key (BYOK) ────────────────────────────────────────────
    const keySection = section("⚡ AI Features — Your Gemini Key");

    const keyDesc = el("p");
    keyDesc.innerHTML = `AI features (resume parsing, chat answers) need a free API key from Google. <strong>Your key is stored only on this device</strong> — we never see it.`;
    css(keyDesc, { fontSize: "12px", color: T.text, lineHeight: "1.6", margin: "0 0 10px" });
    keySection.appendChild(keyDesc);

    const howTo = el("p");
    howTo.innerHTML = `Get a free key at <span style="color:${T.primary};font-weight:600">aistudio.google.com</span> → "Get API key" → Create → Copy.`;
    css(howTo, { fontSize: "12px", color: T.textMuted, lineHeight: "1.6", margin: "0 0 12px",
      background: T.primaryLight, padding: "8px 10px", borderRadius: "7px", border: `1px solid #bfdbfe` });
    keySection.appendChild(howTo);

    const keyRow = el("div");
    css(keyRow, { display: "flex", gap: "6px", alignItems: "center" });

    const keyInput = el("input") as HTMLInputElement;
    keyInput.type = "password";
    keyInput.placeholder = "Paste your Gemini API key (AIza…)";
    css(keyInput, { flex: "1", padding: "8px 10px", border: `1px solid ${T.inputBorder}`,
      borderRadius: "7px", fontSize: "12px", background: T.inputBg, color: T.text,
      outline: "none", fontFamily: "monospace" });

    const showHideBtn = el("button") as HTMLButtonElement;
    showHideBtn.textContent = "👁";
    showHideBtn.title = "Show / hide key";
    css(showHideBtn, { padding: "7px 9px", border: `1px solid ${T.inputBorder}`, borderRadius: "7px",
      background: T.inputBg, cursor: "pointer", fontSize: "13px", flexShrink: "0" });
    showHideBtn.onclick = () => {
      keyInput.type = keyInput.type === "password" ? "text" : "password";
    };

    keyRow.append(keyInput, showHideBtn);
    keySection.appendChild(keyRow);

    const keyStatus = el("div");
    css(keyStatus, { marginTop: "8px", fontSize: "12px", minHeight: "18px" });
    keySection.appendChild(keyStatus);

    const keyBtnRow = el("div");
    css(keyBtnRow, { display: "flex", gap: "6px", marginTop: "10px" });

    const saveKeyBtn = el("button") as HTMLButtonElement;
    saveKeyBtn.textContent = "Save Key";
    css(saveKeyBtn, { flex: "1", padding: "8px 0", background: T.primary, border: "none",
      borderRadius: "7px", color: "#fff", fontSize: "13px", fontWeight: "600", cursor: "pointer" });
    saveKeyBtn.onmouseenter = () => { saveKeyBtn.style.background = T.primaryHover; };
    saveKeyBtn.onmouseleave = () => { saveKeyBtn.style.background = T.primary; };

    const clearKeyBtn = el("button") as HTMLButtonElement;
    clearKeyBtn.textContent = "Clear Key";
    css(clearKeyBtn, { flex: "1", padding: "8px 0", background: T.sectionBg, border: `1px solid ${T.border}`,
      borderRadius: "7px", color: T.textMuted, fontSize: "13px", fontWeight: "600", cursor: "pointer" });

    keyBtnRow.append(saveKeyBtn, clearKeyBtn);
    keySection.appendChild(keyBtnRow);

    // Load existing key (masked)
    chrome.runtime.sendMessage({ type: "GET_GEMINI_KEY" }).then((res: { key?: string } | null) => {
      if (res?.key) {
        keyInput.placeholder = "Key saved — paste a new one to replace";
        keyStatus.textContent = "✅ Key is saved — AI features are enabled";
        keyStatus.style.color = "#15803d";
      } else {
        keyStatus.textContent = "⚠️ No key saved — AI features are disabled";
        keyStatus.style.color = "#b45309";
      }
    }).catch(() => {});

    saveKeyBtn.onclick = async () => {
      const v = keyInput.value.trim();
      if (!v) { keyStatus.textContent = "⚠️ Please paste a key first."; keyStatus.style.color = "#b45309"; return; }
      if (!v.startsWith("AIza")) { keyStatus.textContent = "⚠️ Gemini keys start with \"AIza\" — please check your key."; keyStatus.style.color = "#b45309"; return; }
      saveKeyBtn.disabled = true; saveKeyBtn.textContent = "Saving…";
      try {
        await chrome.runtime.sendMessage({ type: "SAVE_GEMINI_KEY", payload: { key: v } });
        keyInput.value = "";
        keyInput.placeholder = "Key saved — paste a new one to replace";
        keyStatus.textContent = "✅ Key saved! AI features are now enabled.";
        keyStatus.style.color = "#15803d";
      } catch (err) {
        keyStatus.textContent = `Error: ${String(err)}`;
        keyStatus.style.color = "#b45309";
      }
      saveKeyBtn.disabled = false; saveKeyBtn.textContent = "Save Key";
    };

    clearKeyBtn.onclick = async () => {
      await chrome.runtime.sendMessage({ type: "SAVE_GEMINI_KEY", payload: { key: "" } });
      keyInput.value = "";
      keyInput.placeholder = "Paste your Gemini API key (AIza…)";
      keyStatus.textContent = "⚠️ Key cleared — AI features are disabled";
      keyStatus.style.color = "#b45309";
    };

    // ── 3. Data Management ──────────────────────────────────────────────────
    const dataSection = section("💾 Data Management");

    const exportBtn = el("button") as HTMLButtonElement;
    exportBtn.textContent = "⬇ Export Profile (JSON)";
    css(exportBtn, { width: "100%", padding: "9px 0", background: T.sectionBg,
      border: `1px solid ${T.border}`, borderRadius: "7px", color: T.text,
      fontSize: "13px", fontWeight: "600", cursor: "pointer", marginBottom: "8px" });
    exportBtn.onmouseenter = () => { exportBtn.style.background = T.primaryLight; };
    exportBtn.onmouseleave = () => { exportBtn.style.background = T.sectionBg; };
    exportBtn.onclick = () => {
      const data = JSON.stringify(profile, null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "fillr-profile.json"; a.click();
      URL.revokeObjectURL(url);
    };
    dataSection.appendChild(exportBtn);

    const importLabel = el("label") as HTMLLabelElement;
    importLabel.textContent = "⬆ Import Profile (JSON)";
    css(importLabel as unknown as HTMLElement, { display: "block", width: "100%", padding: "9px 0",
      background: T.sectionBg, border: `1px solid ${T.border}`, borderRadius: "7px", color: T.text,
      fontSize: "13px", fontWeight: "600", cursor: "pointer", marginBottom: "8px",
      textAlign: "center", boxSizing: "border-box" });
    const importInput = el("input") as HTMLInputElement;
    importInput.type = "file"; importInput.accept = ".json"; importInput.style.display = "none";
    importInput.onchange = async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const imported = JSON.parse(text) as UserProfile;
        if (!imported.firstName && !imported.email && !imported.phone) {
          importStatus.textContent = "⚠️ Doesn't look like a FillR profile."; importStatus.style.color = "#b45309"; return;
        }
        await chrome.runtime.sendMessage({ type: "SAVE_PROFILE", payload: imported });
        Object.assign(profile, imported);
        importStatus.textContent = "✅ Profile imported! Re-open the Profile tab to see changes.";
        importStatus.style.color = "#15803d";
      } catch {
        importStatus.textContent = "⚠️ Could not read that file."; importStatus.style.color = "#b45309";
      }
    };
    importLabel.appendChild(importInput);
    dataSection.appendChild(importLabel);

    const importStatus = el("div");
    css(importStatus, { fontSize: "12px", minHeight: "16px", marginBottom: "12px" });
    dataSection.appendChild(importStatus);

    const dangerZone = el("div");
    css(dangerZone, { border: "1px solid #fecaca", borderRadius: "8px", padding: "10px" });
    const dangerTitle = el("p");
    dangerTitle.textContent = "⚠️ Danger Zone";
    css(dangerTitle, { fontSize: "11px", fontWeight: "700", color: "#b91c1c", margin: "0 0 6px" });

    const clearAllDesc = el("p");
    clearAllDesc.textContent = "Permanently deletes your profile, resume, API key, and all stored data from this device. Cannot be undone.";
    css(clearAllDesc, { fontSize: "11px", color: T.textMuted, lineHeight: "1.5", margin: "0 0 8px" });

    let clearConfirmPending = false;
    const clearAllBtn = el("button") as HTMLButtonElement;
    clearAllBtn.textContent = "🗑 Clear All Data";
    css(clearAllBtn, { width: "100%", padding: "8px 0", background: "#fee2e2",
      border: "1px solid #fca5a5", borderRadius: "7px", color: "#b91c1c",
      fontSize: "13px", fontWeight: "600", cursor: "pointer" });

    clearAllBtn.onclick = async () => {
      if (!clearConfirmPending) {
        clearConfirmPending = true;
        clearAllBtn.textContent = "⚠️ Click again to confirm — this erases EVERYTHING";
        clearAllBtn.style.background = "#fca5a5";
        setTimeout(() => {
          clearConfirmPending = false;
          clearAllBtn.textContent = "🗑 Clear All Data";
          clearAllBtn.style.background = "#fee2e2";
        }, 4000);
        return;
      }
      clearAllBtn.disabled = true; clearAllBtn.textContent = "Clearing…";
      try {
        await chrome.runtime.sendMessage({ type: "CLEAR_ALL_DATA" });
        clearAllBtn.textContent = "✅ All data cleared. Reload the extension.";
        clearAllBtn.style.background = "#f0fdf4"; clearAllBtn.style.color = "#15803d";
      } catch (err) {
        clearAllBtn.disabled = false; clearAllBtn.textContent = "🗑 Clear All Data";
        clearAllBtn.style.background = "#fee2e2";
      }
    };

    dangerZone.append(dangerTitle, clearAllDesc, clearAllBtn);
    dataSection.appendChild(dangerZone);

    // ── 4. About ────────────────────────────────────────────────────────────
    const aboutSection = section("ℹ️ About FillR");

    const aboutRows: [string, string][] = [
      ["Version", "1.1.0"],
      ["Data storage", "chrome.storage.local (your device only)"],
      ["Network requests", "Only to generativelanguage.googleapis.com when you use AI"],
      ["Source code", "You can inspect every file — no hidden logic"],
    ];

    const aboutList = el("div");
    css(aboutList, { display: "flex", flexDirection: "column", gap: "6px" });
    for (const [k, v] of aboutRows) {
      const row = el("div");
      css(row, { display: "flex", justifyContent: "space-between", padding: "5px 0",
        borderBottom: `1px solid ${T.border}` });
      const keyEl = el("span");
      keyEl.textContent = k;
      css(keyEl, { fontSize: "12px", color: T.textMuted });
      const valEl = el("span");
      valEl.textContent = v;
      css(valEl, { fontSize: "12px", color: T.text, fontWeight: "500", textAlign: "right",
        maxWidth: "170px", wordBreak: "break-word" });
      row.append(keyEl, valEl);
      aboutList.appendChild(row);
    }
    aboutSection.appendChild(aboutList);
  }

  // ── TRACKER TAB ───────────────────────────────────────────────────────────────
  function renderTracker() {
    trackerBody.innerHTML = "";

    const hint = el("p");
    hint.textContent = "Every Auto-Fill you run is logged here — job title, company, date, and how many fields were filled. All data stays on your device.";
    css(hint, { fontSize: "12px", color: T.textMuted, lineHeight: "1.6", margin: "0 0 12px" });
    trackerBody.appendChild(hint);

    const listWrap = el("div");
    trackerBody.appendChild(listWrap);

    function renderEntries(entries: ApplicationEntry[]) {
      listWrap.innerHTML = "";

      if (!entries.length) {
        const empty = el("div");
        css(empty, { textAlign: "center", padding: "28px 0", color: T.textMuted });
        empty.innerHTML = `<div style="font-size:28px;margin-bottom:8px">📋</div><div style="font-size:13px;font-weight:600;margin-bottom:4px">No applications yet</div><div style="font-size:12px">Use Auto-Fill on a job page and it appears here automatically.</div>`;
        listWrap.appendChild(empty);
        return;
      }

      // Summary stats
      const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const thisWeek = entries.filter((e) => e.timestamp > oneWeekAgo).length;

      const statsRow = el("div");
      css(statsRow, { display: "flex", gap: "8px", marginBottom: "12px" });

      const totalCard = el("div");
      css(totalCard, { flex: "1", background: T.primaryLight, borderRadius: "8px", padding: "10px", textAlign: "center", border: `1px solid #bfdbfe` });
      totalCard.innerHTML = `<div style="font-size:22px;font-weight:700;color:${T.primary}">${entries.length}</div><div style="font-size:10px;color:${T.textMuted};text-transform:uppercase;letter-spacing:0.05em;margin-top:2px">Total Applied</div>`;

      const weekCard = el("div");
      css(weekCard, { flex: "1", background: T.successBg, borderRadius: "8px", padding: "10px", textAlign: "center", border: `1px solid #bbf7d0` });
      weekCard.innerHTML = `<div style="font-size:22px;font-weight:700;color:${T.successText}">${thisWeek}</div><div style="font-size:10px;color:${T.textMuted};text-transform:uppercase;letter-spacing:0.05em;margin-top:2px">This Week</div>`;

      statsRow.append(totalCard, weekCard);
      listWrap.appendChild(statsRow);

      // Application cards
      const list = el("div");
      css(list, { display: "flex", flexDirection: "column", gap: "6px" });

      for (const entry of entries) {
        const card = el("div");
        css(card, {
          background: T.sectionBg, borderRadius: "8px", padding: "10px 12px",
          border: `1px solid ${T.border}`, cursor: "pointer",
        });
        card.title = "Click to open";
        card.onclick = () => { try { window.open(entry.url, "_blank"); } catch { /* ignore */ } };
        card.onmouseenter = () => { card.style.borderColor = T.inputBorder; };
        card.onmouseleave = () => { card.style.borderColor = T.border; };

        const titleRow = el("div");
        css(titleRow, { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "3px" });

        const titleEl = el("div");
        titleEl.textContent = entry.jobTitle || "Unknown Role";
        css(titleEl, { fontWeight: "600", fontSize: "13px", color: T.text, flex: "1", marginRight: "6px", wordBreak: "break-word" });

        const atsTag = el("span");
        atsTag.textContent = entry.atsName;
        css(atsTag, { background: T.tagBg, color: T.tagText, padding: "1px 7px", borderRadius: "10px", fontSize: "10px", fontWeight: "600", flexShrink: "0", alignSelf: "center" });

        titleRow.append(titleEl, atsTag);

        const companyEl = el("div");
        companyEl.textContent = entry.company || "Unknown Company";
        css(companyEl, { fontSize: "12px", color: T.textMuted, marginBottom: "5px" });

        const d = new Date(entry.timestamp);
        const dateStr = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
        const metaRow = el("div");
        css(metaRow, { display: "flex", gap: "10px", fontSize: "11px", color: T.textMuted });
        metaRow.innerHTML = `<span>📅 ${dateStr}</span><span>✅ ${entry.fieldsFilled} fields</span>${entry.resumeUploaded ? '<span>📎 Resume</span>' : ""}`;

        card.append(titleRow, companyEl, metaRow);
        list.appendChild(card);
      }
      listWrap.appendChild(list);

      // Clear log
      const clearBtn = el("button") as HTMLButtonElement;
      clearBtn.textContent = "Clear Application Log";
      css(clearBtn, {
        marginTop: "12px", width: "100%", padding: "7px 0", background: "transparent",
        border: `1px solid ${T.inputBorder}`, borderRadius: "7px",
        color: T.textMuted, fontSize: "12px", cursor: "pointer",
      });
      clearBtn.onclick = async () => {
        if (!confirm("Clear your entire application log?")) return;
        await chrome.runtime.sendMessage({ type: "CLEAR_APPLICATION_LOG" });
        renderEntries([]);
      };
      listWrap.appendChild(clearBtn);
    }

    // Initial load
    chrome.runtime.sendMessage({ type: "GET_APPLICATION_LOG" }, (res: ApplicationEntry[] | null) => {
      renderEntries(res ?? []);
    });
  }

  showTab(activeTab);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function renderReadOnlyList(container: HTMLElement, title: string, items: string[]) {
  const wrap = el("div"); wrap.style.marginBottom = "14px";
  const lbl = el("label"); lbl.textContent = title;
  css(lbl, { display: "block", fontSize: "10px", color: T.textMuted, marginBottom: "6px", textTransform: "uppercase", letterSpacing: "0.05em" });
  wrap.appendChild(lbl);
  items.forEach((item) => {
    const row = el("div");
    css(row, { background: T.sectionBg, borderRadius: "6px", padding: "6px 10px", fontSize: "12px", color: T.text, marginBottom: "4px" });
    row.textContent = item;
    wrap.appendChild(row);
  });
  container.appendChild(wrap);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// How many top-level keys hold a non-empty value? Used to detect "Gemini
// returned a valid JSON shape but every field is empty" — a failure mode
// distinct from a network/auth error and worth surfacing in the UI.
function countPopulatedFields(obj: Record<string, unknown>): number {
  let n = 0;
  for (const v of Object.values(obj ?? {})) {
    if (v == null) continue;
    if (Array.isArray(v)) { if (v.length > 0) n++; continue; }
    if (typeof v === "string") { if (v.trim().length > 0) n++; continue; }
    if (typeof v === "object") { if (Object.keys(v).length > 0) n++; continue; }
    n++;
  }
  return n;
}

// ── Job description extractor ─────────────────────────────────────────────────
// Shared by Fill tab (keyword match + cover letter) and Chat tab (Q&A context).
// Tries ATS-specific selectors first so we get just the posting text, not
// navigation / headers / footers. Falls back to <main>/<article>/body.

function grabJobDescription(): string {
  try {
    const SELECTORS = [
      // Greenhouse
      ".job__description.body", ".job__description", "#content .section-content",
      "#content .content-wrapper", ".job-post-content", ".section.page-centered .body",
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
      "#jobDescriptionText", ".jobsearch-JobComponent-description", ".jobsearch-jobDescriptionText",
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
      } catch { /* skip */ }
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

// ── Application tracker helpers (content script only) ────────────────────────

function detectAts(url: string): string {
  if (/greenhouse\.io/i.test(url))                          return "Greenhouse";
  if (/workday\.com|myworkdayjobs/i.test(url))              return "Workday";
  if (/lever\.co\//i.test(url))                             return "Lever";
  if (/linkedin\.com/i.test(url))                           return "LinkedIn";
  if (/indeed\.com/i.test(url))                             return "Indeed";
  if (/ashbyhq\.com/i.test(url))                            return "Ashby";
  if (/icims\.com/i.test(url))                              return "iCIMS";
  if (/smartrecruiters\.com/i.test(url))                    return "SmartRecruiters";
  if (/bamboohr\.com/i.test(url))                           return "BambooHR";
  if (/jobvite\.com/i.test(url))                            return "Jobvite";
  if (/taleo\.net/i.test(url))                              return "Taleo";
  if (/workable\.com/i.test(url))                           return "Workable";
  if (/glassdoor\.com/i.test(url))                          return "Glassdoor";
  if (/wellfound\.com|angel\.co/i.test(url))                return "Wellfound";
  if (/recruitee\.com/i.test(url))                          return "Recruitee";
  if (/teamtailor\.com/i.test(url))                         return "Teamtailor";
  if (/rippling\.com/i.test(url))                           return "Rippling";
  return "Other";
}

function parseJobTitleAndCompany(): { jobTitle: string; company: string } {
  const title = document.title.trim();
  // Strip trailing site names: "| LinkedIn", "- Careers", etc.
  const cleaned = title
    .replace(/\s*[\|–]\s*(LinkedIn|Indeed|Glassdoor|Jobs?|Apply|Careers?|Work With Us)\s*$/i, "")
    .trim();
  // "Job Title - Company" or "Job Title | Company"
  const parts = cleaned.split(/\s*[\|–-]\s+/);
  if (parts.length >= 2 && parts[1].length < 80) {
    return { jobTitle: parts[0].trim(), company: parts[1].trim() };
  }
  // "Job Title at Company"
  const atMatch = cleaned.match(/^(.+?)\s+at\s+(.+)$/i);
  if (atMatch) {
    return { jobTitle: atMatch[1].trim(), company: atMatch[2].trim() };
  }
  // Fallback: title as role, hostname as company
  try {
    const hostname = new URL(window.location.href).hostname.replace(/^www\./, "");
    return { jobTitle: cleaned || "Unknown Role", company: hostname };
  } catch {
    return { jobTitle: cleaned || "Unknown Role", company: "Unknown" };
  }
}

function isSimpleTextField(f: { id?: string; type: string; options?: string[]; role?: string; ariaAutocomplete?: string; tagName?: string }): boolean {
  if ((f.options?.length ?? 0) > 0) return false;
  // Inputs with role="combobox" or "listbox" are dropdowns disguised as text
  // inputs (Greenhouse uses these for gender / ethnicity / sponsorship etc).
  // They MUST go through discovery + AI, not the heuristic-only simple path.
  if (f.role === "combobox" || f.role === "listbox") return false;
  // Greenhouse's React-Select doesn't set role on the input, only on the
  // parent. Check the live DOM as a fallback so these still get routed to AI.
  if (f.id) {
    const el = document.getElementById(f.id);
    if (el && el.tagName === "INPUT") {
      if (el.closest('[class*="__control"]')) return false;
      if (el.closest('[class*="-control"]') && el.getAttribute("aria-autocomplete")) return false;
      if (/^react-select-\d+-input$/.test(el.id)) return false;
    }
  }
  return ["text", "email", "tel", "url", "number"].includes(f.type);
}

// Detect whether a resume / file is already attached on the current page.
// Used to skip the upload step on repeated Auto-Fill clicks so we don't
// stack duplicate uploads.
function isResumeAlreadyAttached(): boolean {
  try {
    // 1. Direct check: any visible file input with files
    const fileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    for (const inp of fileInputs) {
      if ((inp.files?.length ?? 0) > 0) return true;
    }
    // 2. UI indicator: nearby text suggests a file has been attached/uploaded
    const indicators = Array.from(document.querySelectorAll<HTMLElement>(
      '[class*="resume" i], [class*="attach" i], [class*="upload" i], [class*="dropzone" i]'
    ));
    for (const el of indicators) {
      const txt = (el.textContent ?? "").toLowerCase();
      // Look for filename pattern (something.pdf/docx) OR explicit "uploaded"/"attached" text
      if (/\.(pdf|docx?|rtf)\b/i.test(txt)) return true;
      if (/\b(uploaded|attached|file selected|change resume|replace resume|remove file|✓\s*(resume|cv|file))/i.test(txt)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function el(tag = "div"): HTMLElement { return document.createElement(tag); }
function css(el: HTMLElement, styles: Partial<CSSStyleDeclaration>) { Object.assign(el.style, styles); }
function esc(s: string) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function genId(): string { return Math.random().toString(36).slice(2, 10); }

// Merge candidate-info → profile for overlapping fields. Only fills profile
// fields that are currently empty; never overwrites user-edited values.
function mergeCandidateInfoIntoProfile(profile: UserProfile, info: CandidateInfo): UserProfile {
  const merged: UserProfile = { ...profile };
  const yn = (v?: string) => {
    if (!v) return "";
    const s = v.toString().trim().toLowerCase();
    if (/^(y|yes|true|1)/.test(s))    return "yes";
    if (/^(n|no|false|0|n\/a)/.test(s)) return "no";
    return "";
  };
  const isEmpty = (v: unknown) => typeof v !== "string" || !v.trim();

  if (isEmpty(merged.willingToRelocate) && info.willingToRelocate) {
    merged.willingToRelocate = (yn(info.willingToRelocate) || info.willingToRelocate.trim()) as UserProfile["willingToRelocate"];
  }
  if (isEmpty(merged.requiresSponsorship) && info.requiresSponsorship) {
    merged.requiresSponsorship = (yn(info.requiresSponsorship) || info.requiresSponsorship.trim()) as UserProfile["requiresSponsorship"];
  }
  if (isEmpty(merged.workAuthorization) && info.legallyAuthorizedToWork) {
    merged.workAuthorization = (yn(info.legallyAuthorizedToWork) || info.legallyAuthorizedToWork.trim()) as UserProfile["workAuthorization"];
  }
  if (isEmpty(merged.visaStatus)     && info.visaStatus)     merged.visaStatus = info.visaStatus;
  if (isEmpty(merged.noticePeriod)   && info.noticePeriod)   merged.noticePeriod = info.noticePeriod;
  if (isEmpty(merged.expectedSalary) && (info.expectedPayMax || info.expectedPayMin)) {
    merged.expectedSalary = (info.expectedPayMax || info.expectedPayMin || "").toString();
  }
  if (isEmpty(merged.workSchedulePreference) && info.workSchedule) {
    merged.workSchedulePreference = info.workSchedule;
  }
  if (isEmpty(merged.hasRelativesInCompany) && info.relativesAtCompany) {
    merged.hasRelativesInCompany = (yn(info.relativesAtCompany) || info.relativesAtCompany.trim()) as UserProfile["hasRelativesInCompany"];
  }
  if (isEmpty(merged.city)    && info.preferredLocation) {
    // Pull just the first comma-segment as the city
    merged.city = info.preferredLocation.split(",")[0].trim();
  }
  return merged;
}

function tabBtn(text: string, active: boolean): HTMLButtonElement {
  const btn = document.createElement("button"); btn.textContent = text;
  css(btn, {
    flex: "1", padding: "8px 0", border: "none", fontSize: "13px", fontWeight: "600", cursor: "pointer",
    color: active ? T.primary : T.textMuted,
    background: active ? T.primaryLight : "transparent",
    borderBottom: active ? `2px solid ${T.primary}` : "2px solid transparent",
  });
  return btn;
}

function actionBtn(text: string): HTMLButtonElement {
  const btn = document.createElement("button"); btn.textContent = text;
  css(btn, {
    width: "100%", padding: "9px 0", background: T.primary, border: "none",
    borderRadius: "7px", color: "#fff", fontSize: "14px", fontWeight: "600",
    cursor: "pointer", display: "block", marginTop: "4px",
  });
  btn.onmouseenter = () => { if (!btn.disabled) btn.style.background = T.primaryHover; };
  btn.onmouseleave = () => { if (!btn.disabled) btn.style.background = T.primary; };
  return btn;
}

// Extract a concise job description from the current page (title + key sections).
// Wrapped in a try/catch — a DOM exception here must never crash the autofill flow.
function extractJobPageText(): string {
  try {
    // Try dedicated job description containers first (most specific → least specific)
    const containers = [
      // Greenhouse / Lever specific
      '.job__description', '.posting-body', '[class*="posting-description"]',
      // Generic ATS
      '[data-automation="jobDescription"]', '[data-testid*="job-description"]',
      '[class*="job-description"]', '[class*="jobDescription"]', '[class*="job_description"]',
      '[class*="job-details"]', '[class*="jobDetails"]', '[id*="job-description"]',
      '[class*="description-container"]', '[class*="requirements"]',
      '[class*="about-job"]', '[class*="role-description"]',
      '.job-desc', '#job-description', '.jd-wrapper',
      // Broad fallbacks
      'main', 'article', '[role="main"]',
    ];

    for (const sel of containers) {
      try {
        const el = document.querySelector<HTMLElement>(sel);
        if (el && el.innerText.trim().length > 150) {
          return el.innerText.trim().slice(0, 3000);
        }
      } catch { /* invalid selector — skip */ }
    }

    // Last resort: page title
    return document.title.slice(0, 200);
  } catch {
    return "";  // never crash the autofill flow
  }
}

async function collectCrossOriginIframeFields(): Promise<import("../shared/types").SerializedField[]> {
  // Filter out junk iframes BEFORE collecting fields. reCAPTCHA, Google API
  // proxies, ad-tech tracking, etc. often inject 50+ phantom fields into
  // detection that aren't real form inputs.
  const JUNK_IFRAME_PATTERNS = [
    /recaptcha/i, /captcha/i, /hcaptcha/i,
    /googleapis\.com\/static\/proxy/i, /accounts\.google\.com/i,
    /google\.com\/recaptcha/i, /gstatic\.com/i,
    /facebook\.com\/plugins/i, /platform\.twitter\.com/i,
    /youtube\.com\/embed/i, /vimeo\.com/i,
    /doubleclick/i, /googletagmanager/i, /google-analytics/i,
  ];

  const iframes = Array.from(document.querySelectorAll("iframe"))
    .filter(iframe => {
      const src = iframe.src ?? "";
      return !JUNK_IFRAME_PATTERNS.some(re => re.test(src));
    });
  const results: import("../shared/types").SerializedField[] = [];

  await Promise.all(
    iframes.map(async (iframe) => {
      try {
        if (iframe.contentDocument) return;
      } catch { /* cross-origin — proceed */ }

      try {
        const res = await chrome.runtime.sendMessage({
          type: "DETECT_FIELDS_IN_FRAME",
          payload: { src: iframe.src },
        }) as { fields?: import("../shared/types").SerializedField[] } | null;
        if (res?.fields) results.push(...res.fields);
      } catch { /* frame may not have content script yet */ }
    })
  );

  return results;
}
