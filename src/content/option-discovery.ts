// ──────────────────────────────────────────────────────────────────────────────
// OPTION DISCOVERY — Sequential Auto-Open Pre-Pass
// ──────────────────────────────────────────────────────────────────────────────
// Modern dropdowns (React-Select, Material-UI, Headless UI, Radix, custom
// comboboxes) do NOT render their options in the DOM until the user clicks the
// trigger. So when our detector first scans the page, those fields come back
// with options=[]. The AI then has to guess values blindly, which causes the
// "wrong option selected" / "field shows nothing" bug.
//
// This module solves that by, BEFORE the AI runs:
//   1. Identifying every custom dropdown that has no options yet
//   2. Programmatically opening each one (click → poll → scrape → close)
//   3. Caching the discovered options to chrome.storage.local (per page URL)
//   4. Writing the options back into the field objects
//
// After this pass, the AI sees fields with full options arrays and can pick
// the EXACT string from the list. The filler then matches that string against
// the rendered DOM elements with strict equality — eliminating mismatch errors.
// ──────────────────────────────────────────────────────────────────────────────

import type { SerializedField } from "../shared/types";
import {
  simulateClick,
  pollForOptions,
  closeOpenDropdownSafely,
  waitForNoOpenMenu,
  wait,
} from "./filler";

// ── Cache layer ──────────────────────────────────────────────────────────────
// We cache options per exact form URL (host + path). On the same job page,
// the field IDs and dropdowns are identical across visits, so we can skip the
// click+scrape work entirely. TTL is 7 days — long enough to be useful for a
// user who applies to the same job board across multiple roles, short enough
// that stale options on changing forms get refreshed automatically.

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
// v2: bumped after off-by-one bug — old caches contain shifted options
const CACHE_PREFIX = "galaxy_dropdown_cache_v2:";

interface CachedDropdowns {
  timestamp: number;
  options: Record<string, string[]>;
}

function cacheKey(): string {
  return `${CACHE_PREFIX}${location.hostname}${location.pathname}`;
}

async function loadCache(): Promise<Record<string, string[]>> {
  try {
    const key = cacheKey();
    const result = await chrome.storage.local.get(key);
    const cached = result[key] as CachedDropdowns | undefined;
    if (!cached) return {};
    if (Date.now() - cached.timestamp > CACHE_TTL_MS) {
      await chrome.storage.local.remove(key);
      return {};
    }
    return cached.options;
  } catch {
    return {};
  }
}

async function saveCache(options: Record<string, string[]>): Promise<void> {
  try {
    const key = cacheKey();
    const payload: CachedDropdowns = { timestamp: Date.now(), options };
    await chrome.storage.local.set({ [key]: payload });
  } catch {
    /* best-effort — quota exceeded is non-fatal */
  }
}

// ── Discovery decision ──────────────────────────────────────────────────────
// We discover options for fields that:
//   - Are dropdown-typed (tagName="SELECT" after extractFieldInfo runs)
//   - OR are <input role="combobox"> with a fixed option list (NOT typeahead)
//   - Have no options yet
//   - Are NOT native <select>, radio group, or file upload
//
// Why combobox inputs need this: Greenhouse renders gender/ethnicity/disability
// dropdowns as React-Select, which uses an <input role="combobox"> inside a
// container div. The dropdown opens on click and shows a fixed list — same as
// any other dropdown. We distinguish from typeahead inputs (city, country)
// which use aria-autocomplete="list" / "both".

function shouldDiscover(field: SerializedField): boolean {
  if ((field.options?.length ?? 0) > 0) return false;
  if (field.id.startsWith("galaxy-radio-")) return false;
  if (field.isFileUpload) return false;

  const el = document.getElementById(field.id);
  if (!el) return false;

  // Skip page chrome — language selectors, settings menus, account dropdowns
  // that aren't part of the actual application form. These have aria-haspopup
  // but live in <header>/<nav> ancestors.
  if (el.closest("header, nav, [role='banner'], [role='navigation']")) return false;
  const auto = (el.getAttribute("data-automation-id") ?? "").toLowerCase();
  if (/languageSelector|globalSettings|userMenu|accountSettings|changeEmail|signOut/i.test(auto)) return false;
  const aria = (el.getAttribute("aria-label") ?? "").toLowerCase();
  if (/^(settings|language|account|menu)$/i.test(aria.trim())) return false;

  // Custom dropdown div/button (extractFieldInfo set tagName="SELECT")
  if (field.tagName === "SELECT" && el.tagName !== "SELECT") return true;

  // INPUT-based dropdowns. We must catch ALL the ways React-Select / MUI Select
  // / similar libraries identify themselves, because Greenhouse's React-Select
  // does NOT set role="combobox" on the input element — only the parent has
  // class "*__control*". Detect via:
  //   - role="combobox" or "listbox" (standard ARIA)
  //   - id matches react-select-N-input pattern
  //   - parent has class containing "__control" (React-Select v5 BEM convention)
  //   - parent has class containing "-control" (older React-Select)
  //   - has aria-autocomplete attribute
  if (el.tagName === "INPUT") {
    const role = el.getAttribute("role") ?? field.role ?? "";
    if (role === "combobox" || role === "listbox") return true;
    if (/^react-select-\d+-input$/.test(el.id)) return true;
    if (el.closest('[class*="__control"]')) return true;
    if (el.closest('[class*="-control"]')) return true;
    if (el.hasAttribute("aria-autocomplete")) return true;
  }

  return false;
}

// For React-Select inputs, the actual click target (and the place where React's
// onChange handler lives) is the container div, not the input itself. Resolve it.
function resolveDropdownTrigger(field: SerializedField): HTMLElement | null {
  const el = document.getElementById(field.id) as HTMLElement | null;
  if (!el) return null;
  if (el.tagName !== "INPUT") return el;
  // For React-Select / MUI Select inputs, walk up to the container div.
  // Look for the standard React-Select control wrapper class names.
  const trigger =
    (el.closest('[class*="__control"]') as HTMLElement | null) ??
    (el.closest('[class*="-control"]') as HTMLElement | null) ??
    (el.closest('[class*="select-trigger"]') as HTMLElement | null) ??
    (el.closest('[role="combobox"]') as HTMLElement | null) ??
    el.parentElement?.parentElement as HTMLElement | null;
  return trigger ?? el;
}

// ── Single-dropdown scrape ──────────────────────────────────────────────────
// Open the dropdown using the same multi-strategy click sequence as the filler,
// poll for options, scrape their text, close safely.

async function scrapeOneDropdown(field: SerializedField): Promise<string[]> {
  // For React-Select inputs, click the parent container, not the input.
  // Clicking the input itself focuses it but doesn't always open the menu.
  const trigger = resolveDropdownTrigger(field);
  if (!trigger) return [];

  // ── CRITICAL: ensure NO menu is open before we click the next trigger ─────
  // If a previous dropdown's menu is still fading out (React-Select's animation
  // is ~150-300ms), our click here might be absorbed by the previous menu's
  // outside-click handler and our scraper would capture the OLD menu's options.
  // This was the off-by-one bug where field N captured field N-1's options.
  closeOpenDropdownSafely();
  await waitForNoOpenMenu(600);

  // Scroll into view so the click hits a visible element. Some ATS conditionally
  // render dropdowns based on viewport (intersection observer).
  try { trigger.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }); } catch { /* old browsers */ }
  await wait(80);

  // Strategy 1: full click sequence (works for React-Select, MUI, most React UIs)
  trigger.focus();
  simulateClick(trigger);
  // Small initial wait so React processes the click before we poll. Prevents
  // capturing stale option elements that might still be in DOM during transition.
  await wait(60);
  let optionEls = await pollForOptions(500);

  // Strategy 2: pointer events (some React-Select forks need explicit pointerdown)
  if (!optionEls.length) {
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    trigger.dispatchEvent(new PointerEvent("pointerup",   { bubbles: true, cancelable: true, button: 0 }));
    optionEls = await pollForOptions(300);
  }

  // Strategy 3: keyboard ArrowDown (ARIA listbox / Headless UI)
  if (!optionEls.length) {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, keyCode: 40 }));
    optionEls = await pollForOptions(250);
  }

  // Extract option text. Filter junk, dedupe, cap length to avoid pathological cases.
  const seen = new Set<string>();
  const options: string[] = [];
  for (const optEl of optionEls) {
    const raw = (optEl.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!raw) continue;
    if (raw.length > 200) continue; // likely a whole sentence — not a real option
    // Strip placeholder rows like "Select…" / "-- Choose --" / "None"
    if (/^(select(\s+one)?[\s.…]*$|--+|choose|^none$|^---+)/i.test(raw)) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push(raw);
  }

  // Close the dropdown WITHOUT triggering React-Select's reset, and WAIT for
  // it to fully disappear from the DOM before returning. Without this wait,
  // the NEXT scrape captures THIS menu's lingering options.
  closeOpenDropdownSafely();
  await waitForNoOpenMenu(500);
  await wait(60);  // small additional buffer for React state to settle

  return options;
}

// ── Public API ──────────────────────────────────────────────────────────────
// `discoverDropdownOptions(fields, opts?)`: returns Map<fieldId, options[]> for
// all fields that needed (and successfully completed) discovery. Mutates the
// `options` property on the input field objects so downstream code (AI prompt,
// filler matching) can use them directly.

export interface DiscoveryProgress {
  current: number;
  total: number;
  fieldLabel: string;
}

export interface DiscoveryOptions {
  abortSignal?: { aborted: boolean };
  onProgress?: (p: DiscoveryProgress) => void;
  forceRefresh?: boolean;
}

export interface DiscoveryResult {
  /** field-id → options[] map of every field that now has options (cache + scrape) */
  discovered: Map<string, string[]>;
  /** how many fields' options came from cache (no click work) */
  cacheHits: number;
  /** how many fields were freshly scraped this run */
  scraped: number;
  /** how many fields were attempted but yielded zero options */
  failed: number;
}

export async function discoverDropdownOptions(
  fields: SerializedField[],
  opts: DiscoveryOptions = {}
): Promise<DiscoveryResult> {
  const result: DiscoveryResult = {
    discovered: new Map(),
    cacheHits: 0,
    scraped: 0,
    failed: 0,
  };

  const targets = fields.filter(shouldDiscover);
  if (targets.length === 0) return result;

  // ── Cache layer ────────────────────────────────────────────────────────────
  const cache = opts.forceRefresh ? {} : await loadCache();
  const toScrape: SerializedField[] = [];

  for (const f of targets) {
    const cached = cache[f.id];
    if (cached?.length) {
      f.options = cached;
      result.discovered.set(f.id, cached);
      result.cacheHits++;
    } else {
      toScrape.push(f);
    }
  }

  if (result.cacheHits) {
    // Visible feedback: scroll to and briefly highlight each cached field
    const cachedFields = targets.filter(f => result.discovered.has(f.id));
    for (const field of cachedFields) {
      if (opts.abortSignal?.aborted) break;
      const el = document.getElementById(field.id);
      if (!el) continue;
      const visible = (el.closest('[class*="__control"]') as HTMLElement | null) ?? el;
      try { visible.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* old browsers */ }
      const prevOutline = visible.style.outline;
      const prevOffset = visible.style.outlineOffset;
      const prevTransition = visible.style.transition;
      visible.style.transition = "outline-color 0.15s";
      visible.style.outline = "2px solid #7c3aed";
      visible.style.outlineOffset = "2px";
      await wait(120);
      visible.style.outline = prevOutline;
      visible.style.outlineOffset = prevOffset;
      visible.style.transition = prevTransition;
    }
  }

  // ── Scrape uncached dropdowns sequentially ─────────────────────────────────
  // Sequential (not parallel) is intentional: opening multiple dropdowns at once
  // creates collisions and many React libraries close other dropdowns when one
  // opens. Sequential is slower but reliable.
  for (let i = 0; i < toScrape.length; i++) {
    if (opts.abortSignal?.aborted) break;

    const field = toScrape[i];
    opts.onProgress?.({
      current: i + 1,
      total: toScrape.length,
      fieldLabel: field.label || field.ariaLabel || field.placeholder || "(unlabeled)",
    });

    let options: string[] = [];
    try {
      options = await scrapeOneDropdown(field);
    } catch { /* one bad dropdown shouldn't break discovery — silent skip */ }

    if (options.length) {
      field.options = options;
      result.discovered.set(field.id, options);
      cache[field.id] = options;
      result.scraped++;
    } else {
      result.failed++;
    }
  }

  if (result.scraped > 0) {
    await saveCache(cache);
  }

  return result;
}
