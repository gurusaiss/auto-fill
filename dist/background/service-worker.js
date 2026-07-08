const x="galaxy_profile",O="galaxy_resume_file",T="galaxy_candidate_info",I="galaxy_candidate_info_file";async function q(){return(await chrome.storage.local.get(O))[O]??null}async function Y(e){await chrome.storage.local.set({[O]:e})}async function B(){return(await chrome.storage.local.get(T))[T]??null}async function J(e){await chrome.storage.local.set({[T]:e})}async function z(){return(await chrome.storage.local.get(I))[I]??null}async function H(e){await chrome.storage.local.set({[I]:e})}const K={firstName:"",lastName:"",email:"",phone:"",city:"",state:"",country:"",zipCode:"",linkedinUrl:"",portfolioUrl:"",yearsOfExperience:"",currentJobTitle:"",currentCompany:"",highestDegree:"",fieldOfStudy:"",universityName:"",graduationYear:"",visaStatus:"",willingToRelocate:"",requiresSponsorship:"",workAuthorization:"yes",hasRelativesInCompany:"no",workSchedulePreference:"Full-time",noticePeriod:"",expectedSalary:"",summary:"",workExperiences:[],educationHistory:[],skills:[],certifications:[]};async function W(){const e=await chrome.storage.local.get(x);return{...K,...e[x]??{}}}async function V(e){await chrome.storage.local.set({[x]:e})}const A="fillr_gemini_key";async function _(){return(await chrome.storage.local.get(A))[A]??""}async function X(e){const t=e.trim();t?await chrome.storage.local.set({[A]:t}):await chrome.storage.local.remove(A)}async function Q(){await chrome.storage.local.clear()}const E="fillr_application_log";async function F(){return(await chrome.storage.local.get(E))[E]??[]}async function Z(e){const t=await F();t.unshift(e),await chrome.storage.local.set({[E]:t.slice(0,200)})}async function ee(){await chrome.storage.local.remove(E)}const te="application/vnd.openxmlformats-officedocument.wordprocessingml.document",S=["gemini-2.5-flash","gemini-2.0-flash","gemini-1.5-flash"];function R(e,t){return`https://generativelanguage.googleapis.com/v1beta/models/${e}:generateContent?key=${t}`}async function P(e,t,a=0){const n=S[a]??S[0],i=await fetch(R(n,t),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(e)});return i.status!==429?i:a+1<S.length?P(e,t,a+1):(await new Promise(r=>setTimeout(r,8e3)),fetch(R(n,t),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(e)}))}function j(e,t,a,n){if(n)return[{text:`DOCUMENT TEXT:

${n}

${a}`}];if(t==="application/pdf"||t.startsWith("image/"))return[{inline_data:{mime_type:t,data:e}},{text:a}];if(t.startsWith("text/"))return[{text:`DOCUMENT TEXT:

${atob(e)}

${a}`}];if(t===te)throw new Error("DOCX must be passed via precomputedText (extracted in content script)");if(t==="application/msword")throw new Error("Legacy .doc files aren't supported. Please re-save as .docx or .pdf.");return[{inline_data:{mime_type:t,data:e}},{text:a}]}const re=`You are a resume parser. Extract ALL information from this resume.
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
- Return ONLY the JSON object`,ie=`You are parsing a candidate's job-application "input file" / marketing template.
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
- Return ONLY the JSON object`;function M(e,t){var i,r,s,l,o;const n=(((o=(l=(s=(r=(i=e.candidates)==null?void 0:i[0])==null?void 0:r.content)==null?void 0:s.parts)==null?void 0:l[0])==null?void 0:o.text)??"").replace(/```json|```/g,"").trim();if(!n)throw console.warn(`[FillR][Gemini] ${t}: empty response text. Full body:`,e),new Error(`Gemini returned an empty response for ${t}.`);try{return JSON.parse(n)}catch(c){throw console.warn(`[FillR][Gemini] ${t}: JSON parse failed. Raw text:`,n.slice(0,500)),new Error(`Gemini returned non-JSON for ${t}: ${String(c)}`)}}function G(e,t,a,n){const i=(n==null?void 0:n.length)??0;console.log(`[FillR][Gemini] ${e} input — mime: ${t}, base64Len: ${a}, precomputedTextLen: ${i}`),n&&console.log(`[FillR][Gemini] ${e} text preview:`,n.slice(0,400))}async function ne(e,t,a,n){if(!a)throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");G("resume",t,e.length,n);const i=j(e,t,re,n),r=await P({contents:[{parts:i}],generationConfig:{temperature:0,maxOutputTokens:8192,responseMimeType:"application/json"}},a);if(!r.ok){const l=await r.text().catch(()=>"");throw console.warn(`[FillR][Gemini] resume HTTP ${r.status}: ${l.slice(0,500)}`),new Error(`Gemini ${r.status}: ${l.slice(0,200)}`)}const s=M(await r.json(),"resume");return console.log("[FillR][Gemini] resume extracted keys:",Object.keys(s)),s}async function ae(e,t,a,n){if(!a)throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");G("candidate-info",t,e.length,n);const i=j(e,t,ie,n),r=await P({contents:[{parts:i}],generationConfig:{temperature:0,maxOutputTokens:4096,responseMimeType:"application/json"}},a);if(!r.ok){const o=await r.text().catch(()=>"");throw console.warn(`[FillR][Gemini] candidate-info HTTP ${r.status}: ${o.slice(0,500)}`),new Error(`Gemini ${r.status}: ${o.slice(0,200)}`)}const s=M(await r.json(),"candidate-info"),l=Object.entries(s).filter(([,o])=>Array.isArray(o)?o.length>0:typeof o=="string"?o.trim().length>0:o!=null);return console.log(`[FillR][Gemini] candidate-info populated ${l.length} fields:`,l.map(([o])=>o)),s}const se="https://generativelanguage.googleapis.com/v1beta/models",oe="gemini-2.5-flash",g="galaxy_chat_answer_cache",le=100,ce=`You are a writing assistant for a job candidate. Every reply you produce will be pasted directly into a job-application form, recruiter chat, or interview answer. It must read like the candidate wrote it themselves — confident, honest, paste-ready.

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
  0.0   = out-of-scope`;function ue(e){const t=[e.firstName,e.lastName].filter(Boolean).join(" "),a=e.currentJobTitle?`${e.currentJobTitle}${e.currentCompany?` at ${e.currentCompany}`:""}`:"",n=[e.city,e.state,e.country].filter(Boolean).join(", ");return{name:t,headline:a,location:n,yearsOfExperience:e.yearsOfExperience||"",summary:e.summary||"",skills:(e.skills||[]).slice(0,30),experience:(e.workExperiences||[]).slice(0,6).map(i=>({title:i.title||"",company:i.company||"",location:i.location||"",duration:i.startDate&&i.endDate?`${i.startDate} – ${i.endDate}`:i.startDate||i.endDate||"",current:!!i.current,highlights:(i.description||"").split(/\r?\n+/).map(r=>r.replace(/^[•·●◦▪\-*\s]+/,"").trim()).filter(Boolean).slice(0,4)})),education:(e.educationHistory||[]).slice(0,3).map(i=>({degree:i.degree||"",field:i.field||"",institution:i.institution||"",duration:i.graduationYear||"",gpa:i.gpa||""})),certifications:(e.certifications||[]).slice(0,8),workAuthorization:e.workAuthorization||"",requiresSponsorship:e.requiresSponsorship||"",willingToRelocate:e.willingToRelocate||""}}function de(e,t,a,n){const i=ue(t),r=n.trim(),s=r?`

Target job description (factor this into the answer; tie strengths to what the JD asks for, but never invent qualifications):
${r.slice(0,3e3)}`:"";return`Question: ${e}

Style requested: ${a==="detailed"?"detailed":"short"}

Candidate summary:
${t.summary||"(none)"}

Candidate profile (JSON):
${JSON.stringify(i)}${s}

Return the JSON now.`}function pe(e){if(!e)return null;const t=e.replace(/^```(?:json)?\s*/i,"").replace(/\s*```\s*$/i,"").trim();try{return JSON.parse(t)}catch{}const a=t.indexOf("{"),n=t.lastIndexOf("}");if(a>=0&&n>a)try{return JSON.parse(t.slice(a,n+1))}catch{}return null}async function ye(e,t,a,n){var d,h,f;if(!n)throw new Error("Gemini API key is not set. Add your free key in the extension Settings tab.");const i=`${se}/${encodeURIComponent(oe)}:generateContent?key=${encodeURIComponent(n)}`,r={contents:[{role:"user",parts:[{text:t}]}],systemInstruction:{parts:[{text:e}]},generationConfig:{maxOutputTokens:a,temperature:.3,responseMimeType:"application/json",thinkingConfig:{thinkingBudget:0}}},s=[1500,5e3];let l=null,o="";for(let y=0;y<=s.length&&(l=await fetch(i,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(r)}),!(l.ok||(o=await l.text().catch(()=>""),!(l.status===429||l.status===503)||y===s.length)));y++)await new Promise(k=>setTimeout(k,s[y]));if(!l||!l.ok)throw(l==null?void 0:l.status)===429?new Error("Gemini quota exhausted (429). Wait ~60s — free tier is 15 requests/minute."):new Error(`Gemini ${(l==null?void 0:l.status)??"??"}: ${o.slice(0,300)}`);const c=await l.json(),u=(d=c.candidates)==null?void 0:d[0];if(!u){const y=(h=c.promptFeedback)==null?void 0:h.blockReason;throw new Error(y?`Gemini blocked the request (${y})`:"Gemini returned no candidates")}if(u.finishReason==="SAFETY"||u.finishReason==="RECITATION")throw new Error(`Gemini stopped: ${u.finishReason}`);return(((f=u.content)==null?void 0:f.parts)||[]).map(y=>y.text||"").join("").trim()}async function C(e,t,a,n,i=!1,r=""){if(!i){const c=await be(e,n,a);if(c)return{...c,cached:!0}}const s=await ye(ce,de(e,t,n,a),n==="detailed"?1200:600,r),l=pe(s)??{answer:s||"I couldn't generate an answer.",confidence:.3,sourcesUsed:[]},o={answer:l.answer,confidence:typeof l.confidence=="number"?l.confidence:.5,sourcesUsed:Array.isArray(l.sourcesUsed)?l.sourcesUsed:[],cached:!1};return await ge(e,n,a,o),o}async function fe(e,t,a,n){const[i,r]=await Promise.all([C(e,t,a,"short",!1,n),C(e,t,a,"detailed",!1,n)]);return{short:i,detailed:r}}async function he(e,t,a,n,i=!1,r=""){return C(e,t,a,n,i,r)}async function $(){try{await chrome.storage.local.remove(g)}catch{}}function me(e){let t=5381;for(let a=0;a<e.length;a++)t=(t<<5)+t+e.charCodeAt(a)|0;return(t>>>0).toString(36)}function U(e,t,a){const n=a.trim(),i=n?`::jd=${me(n)}`:"";return`${t}::${e.trim().toLowerCase()}${i}`}async function be(e,t,a){try{return((await chrome.storage.local.get(g))[g]??{})[U(e,t,a)]??null}catch{return null}}async function ge(e,t,a,n){try{const r=(await chrome.storage.local.get(g))[g]??{};r[U(e,t,a)]={...n,cached:!1};const s=Object.keys(r);s.length>le&&delete r[s[0]],await chrome.storage.local.set({[g]:r})}catch{}}function _e(e){var i,r,s;const t=[];(e.firstName||e.lastName)&&t.push(`👤 ${[e.firstName,e.lastName].filter(Boolean).join(" ")}`),e.email&&t.push(`📧 ${e.email}`),e.phone&&t.push(`📱 ${e.phone}`),e.currentJobTitle&&t.push(`💼 ${e.currentJobTitle}${e.currentCompany?` at ${e.currentCompany}`:""}`),e.yearsOfExperience&&t.push(`⏳ ${e.yearsOfExperience} year(s) of experience`),e.highestDegree&&t.push(`🎓 ${e.highestDegree}${e.fieldOfStudy?` in ${e.fieldOfStudy}`:""}${e.universityName?` — ${e.universityName}`:""}`),(i=e.skills)!=null&&i.length&&t.push(`🛠 Skills: ${e.skills.slice(0,8).join(", ")}${e.skills.length>8?" …":""}`);const a=((r=e.workExperiences)==null?void 0:r.length)??0,n=((s=e.educationHistory)==null?void 0:s.length)??0;return a&&t.push(`📋 ${a} work experience${a>1?"s":""} extracted`),n&&t.push(`📚 ${n} education entr${n>1?"ies":"y"} extracted`),t.join(`
`)}function we(e){const t=[];return e.dateOfBirth&&t.push(`🎂 DOB: ${e.dateOfBirth}`),e.panNumber&&t.push(`🆔 PAN: ${e.panNumber}`),e.aadharNumber&&t.push(`🪪 Aadhar: ${e.aadharNumber}`),e.currentPay&&t.push(`💰 Current Pay: ${e.currentPay}`),(e.expectedPayMin||e.expectedPayMax)&&t.push(`🎯 Expected: ${e.expectedPayMin??""}${e.expectedPayMax?`–${e.expectedPayMax}`:""}`),e.requiresSponsorship&&t.push(`📄 Sponsorship: ${e.requiresSponsorship}`),e.legallyAuthorizedToWork&&t.push(`✅ Authorized: ${e.legallyAuthorizedToWork}`),e.gender&&t.push(`⚧ Gender: ${e.gender}`),e.disability&&t.push(`♿ Disability: ${e.disability}`),e.veteranStatus&&t.push(`🎖 Veteran: ${e.veteranStatus}`),e.noticePeriod&&t.push(`⏳ Notice: ${e.noticePeriod}`),e.preferredLocation&&t.push(`📍 Preferred: ${e.preferredLocation}`),t.length?t.join(`
`):"No fields extracted."}async function ke(){const e=chrome.runtime.getURL("questions.json"),t=await fetch(e);if(!t.ok)throw new Error(`Bundled questions.json missing (${t.status})`);const a=await t.json();if(!Array.isArray(a))throw new Error("questions.json is not a JSON array");return a.filter(n=>n&&n.active!==!1).sort((n,i)=>(i.priority??0)-(n.priority??0))}chrome.action.onClicked.addListener(async e=>{if(!e.id||!ve(e.url))return;const t=e.id;try{await chrome.tabs.sendMessage(t,{type:"TOGGLE_PANEL"}),chrome.action.setBadgeText({text:"",tabId:t})}catch{try{await chrome.scripting.executeScript({target:{tabId:t,allFrames:!1},files:["content/index.js"]}),await new Promise(a=>setTimeout(a,120)),await chrome.tabs.sendMessage(t,{type:"TOGGLE_PANEL"}),chrome.action.setBadgeText({text:"",tabId:t})}catch{chrome.action.setBadgeText({text:"↻",tabId:t}),chrome.action.setBadgeBackgroundColor({color:"#7c3aed",tabId:t})}}});function ve(e){return!!e&&(e.startsWith("http://")||e.startsWith("https://"))}chrome.runtime.onMessage.addListener((e,t,a)=>(Ae(e,t).then(a).catch(n=>{console.error("[FillR]",n),a({error:String(n)})}),!0));async function Ae(e,t){var a,n;switch(e.type){case"PING":return{ok:!0};case"GET_PROFILE":return W();case"SAVE_PROFILE":return await V(e.payload),$().catch(()=>null),{ok:!0};case"GET_RESUME_FILE":return q();case"SAVE_RESUME_FILE":return e.payload===null?await chrome.storage.local.remove("galaxy_resume_file"):await Y(e.payload),{ok:!0};case"CLASSIFY_FIELDS":{const{fields:i,profile:r,candidateInfo:s,adminAnswers:l}=e.payload;return{mappings:Ie(i,r,s??null,l??[])}}case"GET_CANDIDATE_INFO":return B();case"SAVE_CANDIDATE_INFO":return e.payload===null?await chrome.storage.local.remove("galaxy_candidate_info"):await J(e.payload),{ok:!0};case"GET_CANDIDATE_INFO_FILE":return z();case"SAVE_CANDIDATE_INFO_FILE":return e.payload===null?await chrome.storage.local.remove("galaxy_candidate_info_file"):await H(e.payload),{ok:!0};case"GET_GEMINI_KEY":return{key:await _()};case"SAVE_GEMINI_KEY":return await X(e.payload.key??""),{ok:!0};case"CLEAR_ALL_DATA":return await Q(),{ok:!0};case"GET_APPLICATION_LOG":return F();case"LOG_APPLICATION":return await Z(e.payload),{ok:!0};case"CLEAR_APPLICATION_LOG":return await ee(),{ok:!0};case"PARSE_RESUME":{const i=e.payload;try{const r=await _(),s=await ne(i.fileData,i.mimeType,r,i.precomputedText);return{profile:s,summary:_e(s)}}catch(r){return{profile:{},summary:"",error:String(r)}}}case"PARSE_CANDIDATE_INFO":{const i=e.payload;try{const r=await _(),s=await ae(i.fileData,i.mimeType,r,i.precomputedText);return{info:s,summary:we(s)}}catch(r){return{info:{},summary:"",error:String(r)}}}case"FETCH_ADMIN_QUESTIONS":try{return{questions:await ke()}}catch(i){return{questions:[],error:String(i)}}case"CHAT_ASK_BOTH":{const i=e.payload;try{const r=await _(),{short:s,detailed:l}=await fe(i.question,i.profile,i.jobDescription||"",r);return{short:s,detailed:l}}catch(r){return{error:String(r)}}}case"CHAT_ASK_SINGLE":{const i=e.payload;try{const r=await _();return{answer:await he(i.question,i.profile,i.jobDescription||"",i.style,!!i.force,r)}}catch(r){return{error:String(r)}}}case"CHAT_CLEAR_CACHE":return await $(),{ok:!0};case"DETECT_FIELDS_IN_FRAME":return Se((a=t.tab)==null?void 0:a.id);case"INJECT_FILE":return Ee((n=t.tab)==null?void 0:n.id,e.payload);case"RELOAD_EXTENSION":return setTimeout(()=>{try{chrome.runtime.reload()}catch{}},150),{ok:!0};default:return null}}async function Ee(e,{base64:t,fileName:a,mimeType:n}){var i;if(!e)return{ok:!1,reason:"no tabId"};try{const r=await chrome.scripting.executeScript({target:{tabId:e},world:"MAIN",func:(l,o,c)=>{var u;try{const d=atob(l),h=new Uint8Array(d.length);for(let p=0;p<d.length;p++)h[p]=d.charCodeAt(p);const f=new Blob([h],{type:c}),y=new File([f],o,{type:c,lastModified:Date.now()}),w=new DataTransfer;w.items.add(y);const k=Array.from(document.querySelectorAll('input[type="file"]')),m=k.find(p=>/resume/i.test(p.id)||/resume/i.test(p.name)||/resume/i.test(p.getAttribute("aria-label")??""))??k[0];if(!m)return{ok:!1,reason:"no file input found"};if(m.disabled)return{ok:!1,reason:"file input is disabled"};try{Object.defineProperty(m,"files",{value:w.files,configurable:!0,writable:!0})}catch(p){return{ok:!1,reason:`defineProperty failed: ${String(p)}`}}const L=Object.keys(m).find(p=>p.startsWith("__reactFiber")||p.startsWith("__reactInternalInstance")||p.startsWith("_reactFiber"));if(L){let p=m[L];for(let v=0;v<40&&p;v++){const b=p.memoizedProps??p.pendingProps;if(typeof(b==null?void 0:b.onChange)=="function")try{return b.onChange({target:m,currentTarget:m,preventDefault:()=>{},stopPropagation:()=>{},nativeEvent:new Event("change"),type:"change",persist:()=>{},isPersistent:()=>!0,isDefaultPrevented:()=>!1,isPropagationStopped:()=>!1}),{ok:!0,strategy:`react-onChange-depth-${v}`}}catch{}if(typeof(b==null?void 0:b.onDrop)=="function")try{return b.onDrop({dataTransfer:w,preventDefault:()=>{},stopPropagation:()=>{},nativeEvent:new DragEvent("drop"),type:"drop",persist:()=>{},isPersistent:()=>!0,isDefaultPrevented:()=>!1,isPropagationStopped:()=>!1}),{ok:!0,strategy:`react-onDrop-depth-${v}`}}catch{}p=p.return}}return m.dispatchEvent(new Event("change",{bubbles:!0})),m.dispatchEvent(new InputEvent("input",{bubbles:!0})),(((u=m.files)==null?void 0:u.length)??0)>0?{ok:!0,strategy:"dom-events"}:{ok:!1,reason:"page rejected file after DOM events"}}catch(d){return{ok:!1,reason:String(d)}}},args:[t,a,n]});return((i=r==null?void 0:r[0])==null?void 0:i.result)??{ok:!1,reason:"executeScript returned no result"}}catch(r){return{ok:!1,reason:`executeScript threw: ${String(r)}`}}}async function Se(e){if(!e)return{fields:[]};try{const t=await chrome.scripting.executeScript({target:{tabId:e,allFrames:!0},func:()=>{const i=['input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',"select","textarea"].join(", ");return Array.from(document.querySelectorAll(i)).map(r=>{r.id||(r.id=`gx-${Math.random().toString(36).slice(2,8)}`);const s=r,l=(()=>{if(r.id)try{const f=document.querySelector(`label[for="${CSS.escape(r.id)}"]`);if(f)return f.innerText.trim()}catch{}const d=r.getAttribute("aria-label");if(d)return d.trim();const h=r.closest("label");if(h){const f=h.cloneNode(!0);return f.querySelectorAll("input,select,textarea").forEach(y=>y.remove()),f.innerText.trim()}return s.placeholder||s.name||""})(),o=r.tagName.toLowerCase(),c=o==="input"?s.type||"text":o,u=o==="select"?Array.from(r.options).map(d=>d.text.trim()).filter(d=>d&&!/^(select|--|choose)/i.test(d)):void 0;return{id:r.id,label:l,type:c,tagName:o.toUpperCase(),placeholder:s.placeholder??"",name:s.name??"",ariaLabel:r.getAttribute("aria-label")??"",options:u}})}}),a=[],n=new Set;for(const i of t)for(const r of i.result??[])(r.label||r.name||r.placeholder)&&(n.has(r.id)||(n.add(r.id),a.push(r)));return{fields:a}}catch(t){return console.warn("[FillR] detectFieldsInFrames error:",t),{fields:[]}}}function N(e,t){if(!t.length)return null;const a=[e.label,e.placeholder,e.name,e.ariaLabel].join(" ").toLowerCase();for(const n of t){const i=n.keyword.trim().toLowerCase();if(!i||!n.value.trim())continue;if(a.includes(i))return n.value;const r=i.split(/\s+/).filter(s=>s.length>=4);if(r.length>=2){if(r.filter(l=>a.includes(l)).length/r.length>=.5)return n.value}else if(r.length===1){const s=r[0];if(new RegExp(`\\b${s}\\b`,"i").test(a))return n.value}}return null}const Ne=[{key:"dateOfBirth",patterns:[/date[\s_-]?of[\s_-]?birth/i,/\bdob\b/i,/birth[\s_-]?date/i,/birthday/i]},{key:"panNumber",patterns:[/\bpan[\s_-]?(number|card|no|id)?\b/i,/permanent[\s_-]?account[\s_-]?number/i]},{key:"aadharNumber",patterns:[/aadha?r/i,/\buid[\s_-]?number/i,/unique[\s_-]?id/i]},{key:"driversLicenseNumber",patterns:[/driver'?s?[\s_-]?licen[sc]e/i,/\bdl[\s_-]?(number|no)/i]},{key:"currentPay",patterns:[/current[\s_-]?(salary|pay|ctc)/i,/current[\s_-]?compensation/i,/existing[\s_-]?(salary|ctc)/i,/present[\s_-]?(salary|ctc)/i]},{key:"currentPayBonus",patterns:[/current[\s_-]?bonus/i,/(bonus|tips|incentive).*current/i,/variable[\s_-]?pay/i]},{key:"expectedPayMin",patterns:[/expected[\s_-]?(salary|pay|ctc)[\s_-]?(min|from|low)/i,/minimum[\s_-]?(expected|salary)/i,/salary[\s_-]?range[\s_-]?(min|from)/i]},{key:"expectedPayMax",patterns:[/expected[\s_-]?(salary|pay|ctc)[\s_-]?(max|to|high)/i,/maximum[\s_-]?(expected|salary)/i,/salary[\s_-]?range[\s_-]?(max|to)/i]},{key:"jobProfile",patterns:[/\bjob[\s_-]?profile\b/i,/position[\s_-]?applied/i,/role[\s_-]?applying/i]},{key:"preferredLocation",patterns:[/preferred[\s_-]?location/i,/preferred[\s_-]?(city|state)/i,/relocation[\s_-]?preference/i]},{key:"requiresSponsorship",patterns:[/sponsor/i,/require.*sponsor/i,/need.*sponsor/i,/sponsor.*required/i,/visa.*sponsor/i,/h[\s-]?1[\s-]?b/i]},{key:"legallyAuthorizedToWork",patterns:[/legally[\s_-]?authoriz/i,/authorized[\s_-]?to[\s_-]?work/i,/right[\s_-]?to[\s_-]?work/i,/eligible[\s_-]?to[\s_-]?work/i,/work[\s_-]?authorization/i,/permitted[\s_-]?to[\s_-]?work/i]},{key:"visaStatus",patterns:[/visa[\s_-]?status/i,/visa[\s_-]?type/i,/immigration[\s_-]?status/i,/work[\s_-]?permit/i,/residency[\s_-]?status/i]},{key:"willingToRelocate",patterns:[/relocat/i,/willing.*move/i,/open.*reloc/i]},{key:"gender",patterns:[/\bgender\b/i,/\bsex\b(?!ual)/i,/male.*female/i]},{key:"pronouns",patterns:[/pronoun/i,/\bhe\/him\b/i,/\bshe\/her\b/i,/\bthey\/them\b/i]},{key:"sexualOrientation",patterns:[/sexual[\s_-]?orientation/i,/\borientation\b/i,/\blgbt(q|qia)?\b/i,/\bidentify[\s_-]?my[\s_-]?(sexual[\s_-]?)?orientation/i]},{key:"disability",patterns:[/\bdisabilit/i,/\bdisabled\b/i,/impairment/i,/chronic[\s_-]?condition/i]},{key:"veteranStatus",patterns:[/\bveteran/i,/protected[\s_-]?veteran/i,/military[\s_-]?service/i,/armed[\s_-]?forces/i]},{key:"race",patterns:[/\brace\b/i,/\bracial\b/i]},{key:"ethnicity",patterns:[/ethnicit/i,/ethnic[\s_-]?background/i]},{key:"hispanicOrLatino",patterns:[/hispanic/i,/latino/i,/latin[\s_-]?american/i,/latinx/i]},{key:"drugTestConsent",patterns:[/drug[\s_-]?test/i,/drug[\s_-]?screen/i,/substance[\s_-]?test/i]},{key:"backgroundCheckConsent",patterns:[/background[\s_-]?check/i,/background[\s_-]?verification/i,/\bbgv\b/i,/reference[\s_-]?check/i]},{key:"is18OrOlder",patterns:[/18[\s_-]?(or|years|year)[\s_-]?(older|old|over)/i,/at[\s_-]?least[\s_-]?18/i,/legal[\s_-]?(age|working[\s_-]?age)/i,/minimum[\s_-]?age/i]},{key:"hasCriminalRecord",patterns:[/criminal[\s_-]?record/i,/criminal[\s_-]?history/i,/arrest[\s_-]?record/i]},{key:"convictedOfFelony",patterns:[/felony/i,/convict/i,/\bfelon\b/i,/pleaded[\s_-]?guilty/i]},{key:"relativesAtCompany",patterns:[/\brelative/i,/family[\s_-]?member/i,/blood[\s_-]?relat/i,/spouse.*employ/i,/\bnepotism\b/i]},{key:"previouslyEmployed",patterns:[/previously[\s_-]?(employed|worked)/i,/former[\s_-]?employee/i,/worked[\s_-]?(here|with[\s_-]?us|for[\s_-]?us)[\s_-]?before/i,/past[\s_-]?employee/i,/returning[\s_-]?employee/i]},{key:"workSchedule",patterns:[/work[\s_-]?schedule/i,/shift[\s_-]?preference/i,/work[\s_-]?type/i,/full[\s_-]?time/i,/part[\s_-]?time/i,/employment[\s_-]?type/i,/types?[\s_-]?of[\s_-]?schedules?/i,/schedules?[\s_-]?you[\s_-]?are[\s_-]?willing/i,/willing[\s_-]?to[\s_-]?work[\s_-]?(?:\(|\b)/i]},{key:"willingToWorkShifts",patterns:[/work[\s_-]?(in|on)[\s_-]?shifts/i,/shift[\s_-]?work/i,/night[\s_-]?shift/i,/flexible[\s_-]?hours/i,/rotational[\s_-]?shift/i]},{key:"willingToTravel",patterns:[/willing[\s_-]?to[\s_-]?travel/i,/travel[\s_-]?requirement/i,/open[\s_-]?to[\s_-]?travel/i]},{key:"noticePeriod",patterns:[/notice[\s_-]?period/i,/available[\s_-]?to[\s_-]?(start|join)/i,/when[\s_-]?can[\s_-]?you[\s_-]?(start|join)/i,/earliest[\s_-]?start/i,/joining[\s_-]?date/i,/availability/i,/how[\s_-]?soon/i]},{key:"howHeardAboutUs",patterns:[/\bhow\b[\s\S]{0,60}\b(hear|learn|find|know|come\s+to)\b/i,/\b(hear|learn|heard|learnt)\b[\s\S]{0,40}\babout\b/i,/referral[\s_-]?source/i,/\bsource\b/i,/where[\s_-]?did[\s_-]?you[\s_-]?(hear|learn|find)/i]},{key:"referrerName",patterns:[/referr(er|al)[\s_-]?name/i,/\bwho[\s_-]?referred\b/i,/referred[\s_-]?by/i]}],xe={howHeardAboutUs:"LinkedIn",workSchedule:"Full-time",willingToWorkShifts:"yes",willingToTravel:"yes",is18OrOlder:"yes",drugTestConsent:"yes",backgroundCheckConsent:"yes",legallyAuthorizedToWork:"yes",hasCriminalRecord:"no",convictedOfFelony:"no",relativesAtCompany:"no",previouslyEmployed:"no",gender:"I prefer not to answer",sexualOrientation:"I don't wish to answer",disability:"I don't wish to answer",veteranStatus:"I am not a protected veteran",race:"I don't wish to answer",ethnicity:"I don't wish to answer",hispanicOrLatino:"I don't wish to answer"};function Oe(e,t){if(!t)return null;const a=[e.label,e.placeholder,e.name,e.ariaLabel].join(" ").toLowerCase();for(const{key:n,patterns:i}of Ne)if(i.some(r=>r.test(a))){const r=t[n];if(Array.isArray(r))return r.join(", ");if(typeof r=="string"&&r.trim())return r.trim();const s=xe[n];return s||null}return null}function Te(e){if(!(e.type==="checkbox"||e.tagName==="INPUT"&&e.type==="checkbox"))return!1;const a=[e.label,e.placeholder,e.name,e.ariaLabel].join(" ").toLowerCase();return/\b(do\s+not|don'?t|decline|disagree|opt[\s-]?out|refuse|reject)\b/i.test(a)?!1:/\b(acknowledge|i\s+confirm|i\s+agree|i\s+accept|i\s+consent|i\s+certify|i\s+have\s+read|i\s+have\s+reviewed|i\s+understand|terms\s+(and|&)\s+conditions|privacy\s+policy|read\s+(and|&)\s+(agree|accept|understood)|guidelines)\b/i.test(a)}function Ie(e,t,a=null,n=[]){const i=t.customAnswers??[],r=(a==null?void 0:a.customAnswers)??[],s=[],l=e.map(o=>{const c=(o.label||o.placeholder||o.name||"(no label)").slice(0,80);if(o.isFileUpload)return s.push({label:c,source:"file-upload",key:null,value:""}),{fieldId:o.id,profileKey:null,value:"",skipped:!0,skipReason:"File upload — manual upload required"};if(Ce(o))return s.push({label:c,source:"explicit-skip",key:null,value:""}),{fieldId:o.id,profileKey:null,value:"",skipped:!0,skipReason:"Field intentionally skipped"};if(Te(o))return s.push({label:c,source:"ack-checkbox",key:null,value:"yes"}),{fieldId:o.id,profileKey:null,value:"yes"};let u=N(o,i);if(u!==null)return s.push({label:c,source:"custom-answer",key:null,value:u}),{fieldId:o.id,profileKey:null,value:u};if(u=N(o,n.map(y=>({id:"",keyword:y.keyword,value:y.value}))),u!==null)return s.push({label:c,source:"admin-answer",key:null,value:u}),{fieldId:o.id,profileKey:null,value:u};if(u=N(o,r),u!==null)return s.push({label:c,source:"ci-custom-answer",key:null,value:u}),{fieldId:o.id,profileKey:null,value:u};if(u=Oe(o,a),u!==null)return s.push({label:c,source:"candidate-info",key:null,value:u}),{fieldId:o.id,profileKey:null,value:u};const d=De(o);if(!d)return s.push({label:c,source:"no-match",key:null,value:""}),{fieldId:o.id,profileKey:null,value:""};const h={},f=Pe(d,t,o,h);return s.push({label:c,source:h.usedSmartDefault?"heuristic+smart-default":"heuristic",key:d,value:f}),{fieldId:o.id,profileKey:d,value:f}});if(e.length===0)return l;try{const o=l.filter(c=>c.value).length;console.groupCollapsed(`[FillR] classifyFields — ${e.length} field(s), ${o} with values`);for(const c of s){const u=c.value?"✓":"·";console.log(`${u} [${c.source}] ${c.key?"key="+c.key+" ":""}value=${JSON.stringify(c.value)}  ←  ${c.label}`)}console.groupEnd()}catch{}return l}function Ce(e){const t=[e.label,e.placeholder,e.name,e.ariaLabel].join(" ").toLowerCase();return!!(/extension|ext\b/.test(t)||/country.*phone|phone.*country|country.*code/.test(t)||/\bsearch\b/.test(t)&&!t.includes("job")||/captcha|recaptcha/.test(t)||/one[\s_-]?time|otp\b|verification[\s_-]?code/.test(t)||/credit[\s_-]?card|card[\s_-]?number|cvv|payment/.test(t))}const D={workAuthorization:"yes",requiresSponsorship:"no",willingToRelocate:"yes",hasRelativesInCompany:"no",noticePeriod:"2 weeks"};function Pe(e,t,a,n){var s;let i=t[e];if(Array.isArray(i))return e==="skills"?i.join(", "):"";if(typeof i!="string"&&typeof i!="boolean")return"";if(typeof i=="boolean")return i?"yes":"no";i===""&&D[e]&&(i=D[e],n&&(n.usedSmartDefault=!0));let r=i;if((e==="firstName"||e==="lastName")&&(r=Le(r)),e==="phone"&&(r=Re(r,a)),a.tagName==="SELECT"&&((s=a.options)!=null&&s.length)){const l=r.toLowerCase();return a.options.find(o=>o.toLowerCase().includes(l)||l.includes(o.toLowerCase()))??r}return r}function Le(e){if(!e)return e;const t=e.replace(/[^a-zA-Z]/g,"");return t.length&&(e.match(/[A-Z]/g)??[]).length/t.length>.6?e.toLowerCase().replace(/\b\w/g,n=>n.toUpperCase()):e}function Re(e,t){const a=[t.label,t.placeholder,t.name,t.ariaLabel].join(" ").toLowerCase();if(/country|code|\+/.test(a))return e;let n=e.replace(/^\+\d{1,3}[-\s]?/,"");return n=n.replace(/[^\d]/g,""),n}const $e=[{key:"firstName",patterns:[/first[\s_-]?name/i,/given[\s_-]?name/i,/fname/i,/forename/i,/prenom/i,/^name$/i]},{key:"lastName",patterns:[/last[\s_-]?name/i,/family[\s_-]?name/i,/surname/i,/lname/i,/nom\b/i]},{key:"email",patterns:[/e[\s_-]?mail/i,/e-mail/i]},{key:"phone",patterns:[/phone[\s_-]?number/i,/mobile[\s_-]?number/i,/cell[\s_-]?number/i,/telephone[\s_-]?number/i,/\bphone\b/i,/\bmobile\b/i,/\bcell\b/i,/\btel\b/i,/contact[\s_-]?number/i]},{key:"city",patterns:[/\bcity\b/i,/\btown\b/i,/locality/i,/\bsuburb\b/i,/location[\s_-]?\(city\)/i,/city[\s_-]?of[\s_-]?residence/i,/^location$/i,/\bcurrent[\s_-]?location\b/i,/\bresidence[\s_-]?city\b/i,/job[\s_-]?location/i]},{key:"state",patterns:[/\bstate\b/i,/\bprovince\b/i,/\bregion\b/i,/\bprefecture\b/i]},{key:"country",patterns:[/^(\s*(your|current|primary|home|select)\s+)?country\s*\*?\s*$/i,/\bcountry\s+of\s+(residence|citizenship|origin|birth|nationality)/i,/^country\s*[:.-]/i,/\bnation(?:ality)?\b/i]},{key:"zipCode",patterns:[/zip/i,/postal/i,/post[\s_-]?code/i,/pincode/i]},{key:"linkedinUrl",patterns:[/linkedin/i,/linked[\s_-]?in/i]},{key:"portfolioUrl",patterns:[/portfolio/i,/personal[\s_-]?url/i,/personal[\s_-]?website/i,/\bwebsite\b/i,/github/i,/\burl\b/i,/\blink\b/i]},{key:"yearsOfExperience",patterns:[/years[\s_-]?of[\s_-]?exp/i,/experience[\s_-]?years/i,/total[\s_-]?exp/i,/work[\s_-]?exp.*years/i]},{key:"currentJobTitle",patterns:[/job[\s_-]?title/i,/current[\s_-]?title/i,/\btitle\b/i,/\bposition\b/i,/current[\s_-]?role/i,/current[\s_-]?position/i,/designation/i]},{key:"currentCompany",patterns:[/current[\s_-]?company/i,/current[\s_-]?employer/i,/\bemployer\b/i,/\bcompany\b/i,/\borganization\b/i,/\borganisation\b/i,/where[\s_-]?do[\s_-]?you[\s_-]?work/i]},{key:"highestDegree",patterns:[/highest[\s_-]?degree/i,/education[\s_-]?level/i,/\bdegree\b/i,/qualification/i,/academic[\s_-]?level/i]},{key:"fieldOfStudy",patterns:[/field[\s_-]?of[\s_-]?study/i,/\bmajor\b/i,/specializ/i,/discipline/i,/area[\s_-]?of[\s_-]?study/i,/course[\s_-]?of[\s_-]?study/i]},{key:"universityName",patterns:[/university/i,/\bcollege\b/i,/institution/i,/\bschool\b/i,/alma[\s_-]?mater/i,/attended/i]},{key:"graduationYear",patterns:[/graduation[\s_-]?year/i,/year[\s_-]?of[\s_-]?grad/i,/grad[\s_-]?year/i,/completion[\s_-]?year/i,/expected.*grad/i,/class[\s_-]?of/i]},{key:"visaStatus",patterns:[/visa[\s_-]?status/i,/visa[\s_-]?type/i,/immigration[\s_-]?status/i,/work[\s_-]?permit/i,/residency[\s_-]?status/i]},{key:"requiresSponsorship",patterns:[/sponsorship/i,/require.*sponsor/i,/need.*sponsor/i,/sponsor.*required/i,/visa.*sponsor/i,/h[\s-]?1[\s-]?b/i]},{key:"workAuthorization",patterns:[/legally[\s_-]?authoriz/i,/authorized[\s_-]?to[\s_-]?work/i,/right[\s_-]?to[\s_-]?work/i,/eligible[\s_-]?to[\s_-]?work/i,/work[\s_-]?authorization/i,/permitted[\s_-]?to[\s_-]?work/i]},{key:"willingToRelocate",patterns:[/relocat/i,/willing.*move/i,/open.*reloc/i]},{key:"noticePeriod",patterns:[/notice[\s_-]?period/i,/available[\s_-]?to[\s_-]?(start|join)/i,/when[\s_-]?can[\s_-]?you[\s_-]?start/i,/earliest[\s_-]?start/i,/joining[\s_-]?date/i,/start[\s_-]?date/i,/availability/i,/how[\s_-]?soon/i]},{key:"expectedSalary",patterns:[/expected[\s_-]?salary/i,/desired[\s_-]?salary/i,/salary[\s_-]?expect/i,/compensation[\s_-]?expect/i,/\bctc\b/i,/salary[\s_-]?requirement/i,/annual[\s_-]?salary/i,/target[\s_-]?salary/i,/pay[\s_-]?expect/i,/wage[\s_-]?expect/i,/desired[\s_-]?(annual|gross|base|total)?[\s_-]*(annual|gross|base|total)?[\s_-]*(salary|compensation|pay)/i,/(annual|gross|base)[\s_-]?(annual|gross|base)?[\s_-]?(salary|compensation|pay)/i,/base[\s_-]?compensation/i,/salary[\s_-]?in[\s_-]?your[\s_-]?local/i]},{key:"summary",patterns:[/\bsummary\b/i,/cover[\s_-]?letter/i,/about[\s_-]?yourself/i,/tell[\s_-]?us[\s_-]?about/i,/motivation/i,/why[\s_-]?do[\s_-]?you/i,/additional[\s_-]?info/i,/additional[\s_-]?note/i,/personal[\s_-]?statement/i,/message\b/i]},{key:"skills",patterns:[/\bskills?\b/i,/competenc/i,/expertise/i,/key[\s_-]?skills/i,/technical[\s_-]?skills/i,/proficienc/i]}];function De(e){const t=n=>n.replace(/[*†‡]/g,"").replace(/\(required\)/gi,"").trim(),a=[t(e.label),t(e.placeholder),e.name,e.ariaLabel].join(" ").toLowerCase();for(const{key:n,patterns:i}of $e)if(i.some(r=>r.test(a)))return n;return null}
