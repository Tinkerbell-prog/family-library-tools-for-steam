/**
 * What's new since the last visit, from the date Steam gives each game (when its newest copy
 * joined the family library). Hosts keep one timestamp per family group, the "seen" mark, so
 * no list of games is stored.
 *
 * A new copy of a game the family already had counts as new too, like the New tag. A game
 * that becomes borrowable without a purchase (a member joins the family, for example) keeps
 * its old date, so it doesn't show here.
 */

/**
 * Games that can be borrowed and joined after `seenAt`, newest first. With no mark yet
 * (first visit), nothing is new: the host sets the mark, so nobody gets "400 new games".
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {number|null|undefined} seenAt  ms since epoch
 */
export function newSince(apps, seenAt) {
  if (!(seenAt > 0)) return [];
  return apps
    .filter((a) => !a.excluded && a.acquiredAt > seenAt)
    .sort((a, b) => b.acquiredAt - a.acquiredAt || a.name.localeCompare(b.name));
}

/**
 * The mark to save once these games have been seen: the newest date among them, or null
 * if none has a date. Using Steam's own dates (not the clock) means a library loaded a while
 * ago never hides a game that joined after it.
 * @param {import('./family-api.js').FamilyApp[]} apps
 */
export function seenMark(apps) {
  let max = null;
  for (const a of apps) if (a.acquiredAt > 0 && (max === null || a.acquiredAt > max)) max = a.acquiredAt;
  return max;
}

/** Text for a toolbar badge: '' for none, at most "99+". */
export function badgeText(count) {
  const n = Math.floor(Number(count) || 0);
  if (n <= 0) return '';
  return n > 99 ? '99+' : String(n);
}
