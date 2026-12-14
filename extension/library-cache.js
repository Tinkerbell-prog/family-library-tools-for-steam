/* Family Library Tools for Steam: the loaded family library, kept in chrome.storage.session.
 * That storage lives in memory only and is cleared when the browser closes. Used only when
 * the user turns on "Load my family library when the browser starts". */
const KEY = 'familyLibrary';

/** The cached library for this Steam account, or null. */
export async function readLibraryCache(steamid) {
  try {
    const c = (await chrome.storage.session.get(KEY))[KEY];
    return c && c.steamid === steamid && c.lib ? c.lib : null;
  } catch (_) { return null; }
}

export async function writeLibraryCache(steamid, lib) {
  try { await chrome.storage.session.set({ [KEY]: { steamid, lib, at: Date.now() } }); } catch (_) { /* ignore */ }
}

export async function clearLibraryCache() {
  try { await chrome.storage.session.remove(KEY); } catch (_) { /* ignore */ }
}
