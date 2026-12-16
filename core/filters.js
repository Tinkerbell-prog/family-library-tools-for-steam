/**
 * @typedef {object} FilterOptions
 * @property {'gte'|'eq'|'lte'} [mode]   Compare copies at least / exactly / at most n.
 * @property {number} [n]
 * @property {string} [query]            Case-insensitive name search.
 * @property {Set<string>|string[]|null} [ownerIds]  Keep games owned by ANY of these. null = everyone.
 * @property {'any'|'never'|'played'} [played]  By the signed-in user's play history.
 * @property {ExcludedMode} [excluded]  Games that can't be borrowed: 'hide' (default), 'show' or 'only'.
 */

/** @typedef {'hide'|'show'|'only'} ExcludedMode */

/** Keep apps by whether they can be borrowed: hide excluded ones (default), show all, or only excluded ones. */
export function byAvailability(apps, excluded = 'hide') {
  if (excluded === 'show') return apps;
  const only = excluded === 'only';
  return apps.filter((a) => !!a.excluded === only);
}

/** Days a game counts as "New" after joining the family library. */
export const NEW_DAYS = 14;

/** True if the signed-in user has played it. Missing data counts as never played. */
export const hasPlayed = (a) => a.playtimeMin > 0 || a.lastPlayedAt > 0;

/** True if the game joined the family library within the last `days` days. */
export function isNew(app, { now = Date.now(), days = NEW_DAYS } = {}) {
  return app.acquiredAt != null && app.acquiredAt <= now && now - app.acquiredAt < days * 86_400_000;
}

/**
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {FilterOptions} [opts]
 */
export function filterApps(apps, {
  mode = 'gte', n = 0, query = '', ownerIds = null, played = 'any', excluded = 'hide',
} = {}) {
  const q = String(query).trim().toLowerCase();
  const owners = ownerIds ? new Set(ownerIds) : null;
  return byAvailability(apps, excluded).filter((a) =>
    (played === 'any' || (played === 'played') === hasPlayed(a)) &&
    (mode === 'gte' ? a.copies >= n : mode === 'lte' ? a.copies <= n : a.copies === n) &&
    (!q || a.name.toLowerCase().includes(q)) &&
    (!owners || a.ownerIds.some((id) => owners.has(id))));
}

/**
 * Sort a copy of the list.
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {object} [opts]
 * @param {'copies'|'name'|'size'|'added'} [opts.key]  'added' sorts games with no date last.
 * @param {1|-1} [opts.dir]  1 ascending, -1 descending.
 * @param {(appid: number) => (import('./sizes.js').SizeEntry|undefined)} [opts.sizeOf]
 *   For key 'size'. Not-looked-up games always sort last, then games with no listed size.
 */
export function sortApps(apps, { key = 'copies', dir = -1, sizeOf = () => undefined } = {}) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const sizeRank = (a) => {
    const e = sizeOf(a.appid);
    return !e ? [2, 0] : e.gb === null ? [1, 0] : [0, e.gb];
  };
  return apps.slice().sort((a, b) => {
    if (key === 'name') return dir * byName(a, b);
    if (key === 'added') {
      const ta = a.acquiredAt ?? null, tb = b.acquiredAt ?? null;
      if ((ta === null) !== (tb === null)) return ta === null ? 1 : -1;
      return (ta === null ? 0 : dir * (ta - tb)) || byName(a, b);
    }
    if (key === 'size') {
      const [ga, va] = sizeRank(a), [gb, vb] = sizeRank(b);
      if (ga !== gb) return ga - gb;
      return (ga === 0 ? dir * (va - vb) : 0) || byName(a, b);
    }
    return dir * (a.copies - b.copies) || byName(a, b);
  });
}

/** Counts for the summary cards, over the same games `excluded` would show (default: borrowable only). */
export function copySummary(apps, { excluded = 'hide' } = {}) {
  apps = byAvailability(apps, excluded);
  return {
    all: apps.length,
    one: apps.filter((a) => a.copies === 1).length,
    two: apps.filter((a) => a.copies === 2).length,
    threePlus: apps.filter((a) => a.copies >= 3).length,
  };
}

/** How many games each member owns: SteamID64 -> count. Same `excluded` rule as copySummary. */
export function ownerCounts(apps, { excluded = 'hide' } = {}) {
  const counts = {};
  for (const a of byAvailability(apps, excluded)) for (const id of a.ownerIds) counts[id] = (counts[id] || 0) + 1;
  return counts;
}
