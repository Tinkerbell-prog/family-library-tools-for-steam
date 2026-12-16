/**
 * What to add to Steam's own family markers on a store page: the "A member of your Steam Family
 * already owns this game" banner, and the "In Steam Family Library" tag on purchase boxes that
 * hold several items. Steam shows neither how many copies the family has nor who owns them.
 */

/**
 * @typedef {object} FamilyStatus
 * @property {string}   name
 * @property {number}   copies
 * @property {string[]} owners   Display names.
 * @property {boolean}  excluded  True when it can't be borrowed.
 * @property {string|null} excludeReason
 */

/**
 * A game's family status, or null if it isn't in the family library (for example DLC, which
 * the library leaves out).
 * @param {import('./family-api.js').FamilyLibrary|null|undefined} lib
 * @param {number|string} appid
 * @returns {FamilyStatus|null}
 */
export function familyStatusFor(lib, appid) {
  const id = Number(appid);
  const app = lib?.apps?.find((a) => Number(a.appid) === id);
  if (!app) return null;
  return {
    name: app.name,
    copies: app.copies,
    owners: app.owners.slice(),
    excluded: !!app.excluded,
    excludeReason: app.excluded ? app.excludeReason : null,
  };
}

/**
 * The text to add after Steam's banner text: "2 copies (Ana, Ben)", or why it can't be
 * borrowed. Empty when there's nothing to add.
 * @param {FamilyStatus|null} status
 */
export function familyBadgeText(status) {
  if (!status) return '';
  if (status.excluded) return status.excludeReason || '';
  if (!(status.copies > 0)) return '';
  const count = copiesText(status.copies);
  return status.owners.length ? `${count} (${status.owners.join(', ')})` : count;
}

/** Shown when a box holds items the family library doesn't list. */
export const DLC_NOTE = "Steam doesn't list DLC in the family library, so DLC isn't counted.";

const copiesText = (n) => `${n} ${n === 1 ? 'copy' : 'copies'}`;

/**
 * For a purchase box holding several items: a short copy range for its tag ("2 copies",
 * "1–2 copies") and one tooltip line per item. Only games the family library lists are counted;
 * anything else (DLC, or a game nobody owns) is "not counted". Null if nothing is counted.
 * @param {import('./family-api.js').FamilyLibrary|null|undefined} lib
 * @param {Array<{ appid: number|string, name?: string }>} items  In the order the box lists them.
 * @returns {{ tag: string, lines: string[] }|null}
 */
export function bundleBadge(lib, items) {
  const lines = [];
  const counts = [];
  let uncounted = 0;
  for (const item of items || []) {
    const s = familyStatusFor(lib, item.appid);
    const name = s?.name || item.name || `App ${item.appid}`;
    if (!s) { uncounted++; lines.push(`${name}: not counted`); }
    else if (s.excluded) lines.push(`${name}: ${s.excludeReason}`);
    else { counts.push(s.copies); lines.push(`${name}: ${familyBadgeText(s)}`); }
  }
  if (!counts.length) return null;
  const lo = Math.min(...counts), hi = Math.max(...counts);
  if (uncounted) lines.push(DLC_NOTE);
  return { tag: lo === hi ? copiesText(lo) : `${lo}–${hi} copies`, lines };
}
