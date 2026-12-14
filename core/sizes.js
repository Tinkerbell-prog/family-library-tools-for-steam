import { ApiError, RateLimitedError } from './errors.js';

/**
 * Install sizes. The family API has no size data, so we read the storage requirement
 * each game lists on its store page (store.steampowered.com/api/appdetails).
 * These are the developer's listed numbers, so treat them as estimates.
 *
 * @typedef {object} SizeEntry
 * @property {number|null} gb  Listed size in GB, or null if the store lists none.
 * @property {number}      t   When it was looked up (ms since epoch).
 */

export const SIZE_TTL_MS = 30 * 24 * 60 * 60 * 1000;  // re-check listed sizes monthly
export const SIZE_REQUEST_GAP_MS = 1600;              // Steam allows roughly 200 store lookups per 5 minutes

/** Largest storage figure found in a requirements HTML block, in GB, or null. */
export function parseStorageGb(html) {
  const text = String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  const re = /(storage|hard drive|hard disk|disk space|hdd|ssd)[^:\n]{0,25}:\s*(\d+(?:[.,]\d+)?)\s*(tb|gb|mb)/gi;
  let best = null;
  for (const m of text.matchAll(re)) {
    const num = parseFloat(m[2].replace(',', '.'));
    const unit = m[3].toLowerCase();
    const gb = unit === 'tb' ? num * 1024 : unit === 'mb' ? num / 1024 : num;
    if (Number.isFinite(gb) && (best === null || gb > best)) best = gb;
  }
  return best;
}

/** Extract the listed size (GB or null) from an appdetails JSON response. */
export function gbFromAppDetails(json, appid) {
  const entry = json?.[String(appid)];
  if (!entry?.success || !entry.data) return null;
  const d = entry.data;
  for (const r of [d.pc_requirements, d.linux_requirements, d.mac_requirements]) {
    if (!r || Array.isArray(r)) continue;
    const gb = parseStorageGb(r.minimum) ?? parseStorageGb(r.recommended);
    if (gb !== null) return gb;
  }
  return null;
}

/** "500 MB", "4.5 GB", "150 GB", "?" (none listed) or "" (not looked up). */
export function formatSize(entry) {
  if (!entry) return '';
  if (entry.gb === null) return '?';
  if (entry.gb < 1) return `${Math.max(1, Math.round(entry.gb * 1024))} MB`;
  return `${entry.gb >= 10 ? Math.round(entry.gb) : Math.round(entry.gb * 10) / 10} GB`;
}

/**
 * Throttled, cached size lookups.
 *
 * @param {object} opts
 * @param {import('./http.js').HttpAdapter} opts.http
 * @param {Record<string, SizeEntry>} [opts.initial]   Previously saved entries (stale ones are dropped).
 * @param {(entries: Record<string, SizeEntry>) => void} [opts.onChange]  Called after each new lookup, to persist.
 * @param {number} [opts.gapMs]
 * @param {number} [opts.ttlMs]
 * @param {() => number} [opts.now]
 * @param {(ms: number) => Promise<void>} [opts.sleep]
 */
export function createSizeService({
  http,
  initial = {},
  onChange,
  gapMs = SIZE_REQUEST_GAP_MS,
  ttlMs = SIZE_TTL_MS,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  /** @type {Record<string, SizeEntry>} */
  const entries = {};
  for (const [id, e] of Object.entries(initial || {})) {
    if (e && typeof e.t === 'number' && now() - e.t < ttlMs) entries[id] = e;
  }
  let last = 0;

  /** Cached entry, or undefined if never looked up. */
  const known = (appid) => entries[String(appid)];

  /** Look up a size (uses the cache first). Resolves to GB or null. */
  async function lookup(appid) {
    const hit = known(appid);
    if (hit) return hit.gb;
    const wait = last + gapMs - now();
    if (wait > 0) await sleep(wait);
    last = now();
    let json;
    try {
      json = await http.fetchJson(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=english`);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 429 || e.status === 403)) throw new RateLimitedError();
      throw e;
    }
    const gb = gbFromAppDetails(json, appid);
    entries[String(appid)] = { gb, t: now() };
    onChange?.(entries);
    return gb;
  }

  return { known, lookup, entries: () => ({ ...entries }), gapMs };
}
