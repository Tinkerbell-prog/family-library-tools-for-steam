/* Family Library Tools for Steam: when you last looked at each family's library, for
 * "games that joined since your last visit" and the toolbar count. Two timestamps per family
 * group id in chrome.storage.local, no list of games. Each is Steam's date for the newest game
 * seen (see seenMark in core/whats-new.js), so they only ever move forward. */
const VISIT_KEY = 'lastVisit';    // moves on when "since your last visit" is dismissed
const OPENED_KEY = 'lastOpened';  // moves on whenever the library page shows the games

async function readMark(key, groupId) {
  try {
    const t = (await chrome.storage.local.get(key))[key]?.[groupId];
    return t > 0 ? t : null;
  } catch (_) { return null; }
}

/** Save a newer mark for this family group. Older or missing ones are ignored. */
async function writeMark(key, groupId, at) {
  if (!groupId || !(at > 0)) return;
  try {
    const all = (await chrome.storage.local.get(key))[key] || {};
    if (all[groupId] >= at) return;
    await chrome.storage.local.set({ [key]: { ...all, [groupId]: at } });
  } catch (_) { /* ignore */ }
}

/** The last visit mark for this family group (ms), or null on the first visit. */
export const readLastVisit = (groupId) => readMark(VISIT_KEY, groupId);
export const writeLastVisit = (groupId, at) => writeMark(VISIT_KEY, groupId, at);

/** The library page showed the games up to this mark, so the toolbar count starts after it. */
export const writeLastOpened = (groupId, at) => writeMark(OPENED_KEY, groupId, at);

/** Where the toolbar count starts: the later of the two marks, or null on the first visit. */
export async function readCountFrom(groupId) {
  const visit = await readLastVisit(groupId);
  if (visit === null) return null;
  return Math.max(visit, (await readMark(OPENED_KEY, groupId)) ?? 0);
}

// ---------------------------------------------------------------- toolbar count
// Steam's family blue, like the "In Steam Family Library" tag.
const BADGE_COLOR = '#1a9fff';

/** Show a count on the toolbar icon ('' clears it). */
export async function setToolbarCount(text) {
  try {
    await chrome.action.setBadgeText({ text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
      await chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
    }
  } catch (_) { /* ignore */ }
}
