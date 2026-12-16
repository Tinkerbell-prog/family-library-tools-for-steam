/**
 * @typedef {object} FilterOptions
 * @property {'gte'|'eq'|'lte'} [mode]   Compare copies at least / exactly / at most n.
 * @property {number} [n]
 * @property {string} [query]            Case-insensitive name search.
 * @property {Set<string>|string[]|null} [ownerIds]  Keep games owned by ANY of these. null = everyone.
 * @property {'any'|'never'|'played'} [played]  By the signed-in user's play history.
 * @property {ExcludedMode} [excluded]  Games that can't be borrowed: 'hide' (default), 'show' or 'only'.
 * @property {MultiplayerMode|Iterable<MultiplayerMode>} [multiplayer]  By store category; with several,
 *   games matching ANY of them. 'any' or none = no filter. Games whose categories aren't
 *   known yet are left out until they are (see needsCategories).
 * @property {(appid: number) => (number[]|null|undefined)} [catsOf]  Store categories, for multiplayer.
 * @property {Set<number>|number[]|null} [appids]  Keep only these games (for "Show them" on what's new). null = all.
 */

/** @typedef {'any'|'multi'|'coop'|'onecopy'} MultiplayerMode */

/**
 * Steam store category ids for each multiplayer filter. 'any' needs no categories.
 * 1 Multi-player, 9 Co-op, 20 MMO, 24 Shared/Split Screen, 27 Cross-Platform Multiplayer,
 * 36 Online PvP, 37 Shared/Split Screen PvP, 38 Online Co-op, 39 Shared/Split Screen Co-op,
 * 44 Remote Play Together, 47 LAN PvP, 48 LAN Co-op, 49 PvP.
 * Publishers often tag only "Multi-player" or "Co-op" without saying where it's played, so the
 * filters don't split online from LAN. 'onecopy' is play that needs only one copy: one screen,
 * or Remote Play Together streaming from the host.
 */
export const MULTIPLAYER_CATEGORIES = {
  multi: [1, 9, 20, 24, 27, 36, 37, 38, 39, 47, 48, 49],
  coop: [9, 38, 39, 48],
  onecopy: [24, 37, 39, 44],
};

const modesOf = (m) => (typeof m === 'string' ? [m] : [...(m ?? [])]).filter((x) => x && x !== 'any');

/**
 * True if store categories match a multiplayer filter, or any of several. No filter matches
 * everything; otherwise unknown (undefined) or no store data (null) never match.
 */
export function matchesMultiplayer(cats, mode = 'any') {
  const modes = modesOf(mode);
  if (!modes.length) return true;
  if (!Array.isArray(cats)) return false;
  return modes.some((m) => (MULTIPLAYER_CATEGORIES[m] ?? []).some((c) => cats.includes(c)));
}

/**
 * The games to look sizes or categories up for while a multiplayer filter is on: the ones the
 * filter shows, plus the ones it may show once their categories are known.
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {FilterOptions} [opts]  The same options as filterApps.
 */
export function multiplayerCandidates(apps, opts = {}) {
  const { multiplayer = 'any', catsOf = () => undefined } = opts;
  return filterApps(apps, { ...opts, multiplayer: 'any' }).filter((a) => {
    const cats = catsOf(a.appid);
    return cats === undefined || matchesMultiplayer(cats, multiplayer);
  });
}

/** Appids among `apps` whose store categories haven't been looked up yet. */
export function needsCategories(apps, catsOf) {
  return apps.filter((a) => catsOf(a.appid) === undefined).map((a) => a.appid);
}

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
  multiplayer = 'any', catsOf = () => undefined, appids = null,
} = {}) {
  const q = String(query).trim().toLowerCase();
  const owners = ownerIds ? new Set(ownerIds) : null;
  const only = appids ? new Set(appids) : null;
  return byAvailability(apps, excluded).filter((a) =>
    (!only || only.has(a.appid)) &&
    (played === 'any' || (played === 'played') === hasPlayed(a)) &&
    (mode === 'gte' ? a.copies >= n : mode === 'lte' ? a.copies <= n : a.copies === n) &&
    (!q || a.name.toLowerCase().includes(q)) &&
    (!owners || a.ownerIds.some((id) => owners.has(id))) &&
    (!modesOf(multiplayer).length || matchesMultiplayer(catsOf(a.appid), multiplayer)));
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
