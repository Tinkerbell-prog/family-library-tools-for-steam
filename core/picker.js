export const PICK_MAX_LOOKUPS = 30;

/** Fisher-Yates shuffle of a copy. */
export function shuffled(list, random = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Pick a random game from candidates, optionally under a size limit.
 *
 * Without a limit this is a uniform random pick with no network calls.
 * With a limit, candidates are walked in random order: cached sizes are checked for free,
 * unknown ones are looked up (throttled by the size service) until one fits, so every
 * eligible game has a fair chance and only as many lookups happen as needed.
 *
 * Games that can't be borrowed (excluded) are never picked, even if the caller passes them.
 *
 * @param {import('./family-api.js').FamilyApp[]} candidates
 * @param {object} [opts]
 * @param {number|null} [opts.maxGb]        null/undefined = no size limit.
 * @param {boolean} [opts.allowUnknown]     Count games with no listed size as fitting.
 * @param {{ known: Function, lookup: Function }} [opts.sizes]  A size service (required with maxGb).
 * @param {number} [opts.maxLookups]
 * @param {(checked: number) => void} [opts.onProgress]
 * @param {() => number} [opts.random]
 * @returns {Promise<{ app: object|null, lookups: number, reason?: 'empty'|'none-fit'|'lookup-limit' }>}
 */
export async function pickRandomApp(candidates, {
  maxGb = null,
  allowUnknown = false,
  sizes,
  maxLookups = PICK_MAX_LOOKUPS,
  onProgress,
  random = Math.random,
} = {}) {
  candidates = candidates.filter((a) => !a.excluded);
  if (!candidates.length) return { app: null, lookups: 0, reason: 'empty' };
  if (maxGb == null) return { app: candidates[Math.floor(random() * candidates.length)], lookups: 0 };
  if (!sizes) throw new Error('pickRandomApp: a size service is required when maxGb is set.');

  const fits = (gb) => (gb === null ? allowUnknown : gb <= maxGb);
  let lookups = 0;
  let skipped = 0;
  for (const a of shuffled(candidates, random)) {
    const hit = sizes.known(a.appid);
    let gb;
    if (hit) gb = hit.gb;
    else {
      if (lookups >= maxLookups) { skipped++; continue; }
      onProgress?.(lookups);
      gb = await sizes.lookup(a.appid);
      lookups++;
    }
    if (fits(gb)) return { app: a, lookups };
  }
  return { app: null, lookups, reason: skipped ? 'lookup-limit' : 'none-fit' };
}
