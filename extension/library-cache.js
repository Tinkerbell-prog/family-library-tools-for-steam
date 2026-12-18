/* Family Library Tools for Steam: the loaded family library, kept in chrome.storage.session.
 * That storage lives in memory only and is cleared when the browser closes or the user signs out
 * of Steam. One copy, whichever part loaded it (startup, the library page or a store page):
 * store pages and the new games check reuse it for an hour, and the library page opens with it
 * if it is under 10 minutes old, or whatever its age when "Load my family library when the browser
 * starts" is on. */
const KEY = 'familyLibrary';

/**
 * The cached library for this Steam account, or null.
 * @param {string} steamid
 * @param {{ maxAgeMs?: number }} [opts]  Ignore a library loaded longer ago than this.
 */
export async function readLibraryCache(steamid, { maxAgeMs = Infinity } = {}) {
  try {
    const c = (await chrome.storage.session.get(KEY))[KEY];
    if (!c || c.steamid !== steamid || !c.lib) return null;
    return Date.now() - (c.at || 0) <= maxAgeMs ? c.lib : null;
  } catch (_) { return null; }
}

export async function writeLibraryCache(steamid, lib) {
  try { await chrome.storage.session.set({ [KEY]: { steamid, lib, at: Date.now() } }); } catch (_) { /* ignore */ }
}

export async function clearLibraryCache() {
  try { await chrome.storage.session.remove(KEY); } catch (_) { /* ignore */ }
}
