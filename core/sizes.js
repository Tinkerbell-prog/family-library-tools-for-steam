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
 * Combine two sets of saved size entries, keeping the newer lookup for each game and
 * dropping expired ones. Used when more than one place (a page and a background task)
 * writes to the same cache.
 * @param {Record<string, SizeEntry>} a
 * @param {Record<string, SizeEntry>} b
 * @param {{ ttlMs?: number, now?: number }} [opts]
 * @returns {Record<string, SizeEntry>}
 */
export function mergeSizeEntries(a, b, { ttlMs = SIZE_TTL_MS, now = Date.now() } = {}) {
  const out = {};
  for (const src of [a, b]) {
    for (const [id, e] of Object.entries(src || {})) {
      if (!e || typeof e.t !== 'number' || now - e.t >= ttlMs) continue;
      if (!out[id] || out[id].t < e.t) out[id] = e;
    }
  }
  return out;
}

/**
 * The order to look sizes up in ahead of time: games with the most copies first (the ones
 * a group is most likely to play together), then by name. Skips games already cached.
 * Accepts library apps (`copies`) or raw GetSharedLibraryApps entries (`owner_steamids`).
 * @param {Array<{ appid: number|string, name?: string, copies?: number, owner_steamids?: string[] }>} apps
 * @param {(appid: number) => SizeEntry|undefined} [known]
 * @returns {number[]} appids
 */
export function sizePrefetchOrder(apps, known = () => undefined) {
  return (apps || [])
    // Skip games that can't be borrowed: mapped apps say `excluded`, raw API apps `exclude_reason`.
    .filter((a) => !a.excluded && !(Number(a.exclude_reason) > 0))
    .map((a) => ({
      appid: Number(a.appid),
      name: String(a.name ?? ''),
      copies: a.copies ?? (a.owner_steamids ?? []).length,
    }))
    .filter((a) => Number.isFinite(a.appid) && !known(a.appid))
    .sort((x, y) => y.copies - x.copies || x.name.localeCompare(y.name))
    .map((a) => a.appid);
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

  /**
   * Take in entries found elsewhere (for example by a background task), keeping the newer
   * lookup for each game. Returns how many entries changed. Does not call onChange.
   * @param {Record<string, SizeEntry>} other
   */
  function merge(other) {
    let changed = 0;
    for (const [id, e] of Object.entries(mergeSizeEntries({}, other, { ttlMs, now: now() }))) {
      if (!entries[id] || entries[id].t < e.t) { entries[id] = e; changed++; }
    }
    return changed;
  }

  return { known, lookup, merge, entries: () => ({ ...entries }), gapMs };
}
