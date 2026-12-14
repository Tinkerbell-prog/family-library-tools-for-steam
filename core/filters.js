/**
 * @typedef {object} FilterOptions
 * @property {'gte'|'eq'|'lte'} [mode]   Compare copies at least / exactly / at most n.
 * @property {number} [n]
 * @property {string} [query]            Case-insensitive name search.
 * @property {Set<string>|string[]|null} [ownerIds]  Keep games owned by ANY of these. null = everyone.
 */

/**
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {FilterOptions} [opts]
 */
export function filterApps(apps, { mode = 'gte', n = 0, query = '', ownerIds = null } = {}) {
  const q = String(query).trim().toLowerCase();
  const owners = ownerIds ? new Set(ownerIds) : null;
  return apps.filter((a) =>
    (mode === 'gte' ? a.copies >= n : mode === 'lte' ? a.copies <= n : a.copies === n) &&
    (!q || a.name.toLowerCase().includes(q)) &&
    (!owners || a.ownerIds.some((id) => owners.has(id))));
}

/**
 * Sort a copy of the list.
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {object} [opts]
 * @param {'copies'|'name'|'size'} [opts.key]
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
    if (key === 'size') {
      const [ga, va] = sizeRank(a), [gb, vb] = sizeRank(b);
      if (ga !== gb) return ga - gb;
      return (ga === 0 ? dir * (va - vb) : 0) || byName(a, b);
    }
    return dir * (a.copies - b.copies) || byName(a, b);
  });
}

/** Counts for the summary cards. */
export function copySummary(apps) {
  return {
    all: apps.length,
    one: apps.filter((a) => a.copies === 1).length,
    two: apps.filter((a) => a.copies === 2).length,
    threePlus: apps.filter((a) => a.copies >= 3).length,
  };
}

/** How many games each member owns: SteamID64 -> count. */
export function ownerCounts(apps) {
  const counts = {};
  for (const a of apps) for (const id of a.ownerIds) counts[id] = (counts[id] || 0) + 1;
  return counts;
}
