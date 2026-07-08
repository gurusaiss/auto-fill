# FillR — Privacy-First Job Form Auto-Filler

> **Your data never leaves your device.**  
> Auto-fill job applications on any site — Greenhouse, Workday, Lever, LinkedIn, Indeed, and more.  
> No backend. No tracking. No data sold. Ever.

---

## Why FillR?

Most auto-fill extensions store your resume on *their* servers. FillR is different:

| Feature | Other Extensions | FillR |
|---------|-----------------|-------|
| Where your data lives | Their cloud servers | **Your device only** |
| What they can see | Your resume, contacts, salary | **Nothing — zero** |
| AI features | Shared API key (your data goes to them first) | **Your own key → Google directly** |
| Analytics / tracking | Usually yes | **None** |
| Open source | Rarely | **Yes — inspect every file** |

---

## What It Does

- **Auto-fills forms** on 20+ ATS platforms with one click
- **Parses your resume** (PDF or DOCX) into structured profile data — runs via your own Gemini API key
- **AI-powered answers** — short & detailed answers for open-ended questions, tailored to the job description
- **EEO / demographics** — handles sensitive fields gracefully (defaults to "prefer not to answer")
- **Complex dropdowns** — React-Select, custom ARIA dropdowns, typeahead fields, month/year pickers
- **Multi-entry expansion** — automatically adds work experience, education, and skills entries
- **Export / Import** your profile as JSON — own your data completely

---

## Installation (Load as Unpacked Extension)

1. **Download / clone** this repository
2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
3. Open Chrome → `chrome://extensions`
4. Enable **Developer mode** (top-right toggle)
5. Click **Load unpacked** → select the `dist/` folder
6. The FillR icon appears in your toolbar

> **No Chrome Web Store required.** You run the code directly — no middleman.

---

## First-Time Setup

### 1. Add Your Free Gemini API Key (for AI features)

AI features (resume parsing, chat answers) are optional. Without a key, FillR still auto-fills forms using its built-in heuristics — no AI needed.

To enable AI:
1. Go to [aistudio.google.com](https://aistudio.google.com) → **Get API key** → **Create API key** → Copy it
2. Click the FillR extension icon → open the **⚙️ Settings** tab
3. Paste your key → **Save Key**

Your key is stored in `chrome.storage.local` on your device only. It is sent directly from your browser to `generativelanguage.googleapis.com` when you trigger an AI action — it never passes through any server we control.

### 2. Fill Your Profile

- Go to the **Profile** tab and fill in your details manually, OR
- Go to the **Profile → Resume** section, upload your PDF/DOCX, and let AI extract the data

### 3. Auto-Fill a Job Application

1. Navigate to any job application page
2. Click the FillR toolbar icon
3. Click **⚡ Auto-Fill This Page**

---

## Privacy Details

### What stays on your device (always):
- Your profile (name, contact, experience, education, skills)
- Your uploaded resume file
- Your Gemini API key
- Filled dropdown option cache
- Chat answer cache

### What goes over the network (only when you trigger it):
- **Your resume text → Google Gemini API** — only when you click "Parse Resume" or use AI chat
- This call goes from your browser **directly** to Google — FillR has no server in between

### What never happens:
- No analytics or telemetry
- No crash reporting
- No A/B testing
- No usage tracking
- No data sold to anyone

---

## Building from Source

```bash
npm install
npm run build      # builds to dist/
```

The built `dist/` folder is the extension. Load it as an unpacked extension in Chrome.

---

## Data Management

In the **⚙️ Settings** tab:
- **Export Profile** — download your profile as a JSON file
- **Import Profile** — restore from a previously exported JSON
- **Clear All Data** — permanently wipe everything from your device (profile, resume, key, cache)

---

## Architecture — Why It's Private by Design

```
Your Browser
├── chrome.storage.local  ← ALL your data lives here, never leaves
├── Content Script        ← reads the page, fills form fields (pure local)
└── Service Worker        ← handles storage + AI calls
    └── On AI action only:
        └── fetch() → generativelanguage.googleapis.com
                       (using YOUR key, from YOUR browser)
```

There is no FillR server. There is no database. There is no account. There is no cloud sync. Just local storage and (optionally) direct calls to Google's API using your own key.

---

## License

MIT — use it, sell it, modify it, inspect it.
