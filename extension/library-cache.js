/* Family Library Tools for Steam: the loaded family library, kept in chrome.storage.session.
 * That storage lives in memory only and is cleared when the browser closes. Used by
 * "Load my family library when the browser starts", and by the copy count added to Steam's
 * family banner on store pages, so browsing the store loads the library at most once an hour. */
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
