/* Family Library Tools for Steam: user settings (options page), in chrome.storage.local.
 * Every setting is off unless the user turns it on. Background sizes build on the library
 * loaded at startup, so they only count as on when that is on too. The check for new games
 * stands on its own. */
export const SETTINGS = {
  backgroundLibrary: 'backgroundLibrary',  // load the family library when the browser starts
  backgroundSizes: 'backgroundSizes',      // look up install sizes in the background
  backgroundNew: 'backgroundNew',          // check for new family games and count them on the toolbar icon
};

/** @returns {Promise<{ backgroundLibrary: boolean, backgroundSizes: boolean, backgroundNew: boolean }>} */
export async function getSettings() {
  let stored = {};
  try { stored = await chrome.storage.local.get(Object.values(SETTINGS)); } catch (_) { /* defaults */ }
  const on = (name) => stored[SETTINGS[name]] === true;
  return {
    backgroundLibrary: on('backgroundLibrary'),
    backgroundSizes: on('backgroundLibrary') && on('backgroundSizes'),
    backgroundNew: on('backgroundNew'),
  };
}

export async function setSetting(name, on) {
  await chrome.storage.local.set({ [SETTINGS[name]]: on === true });
}
