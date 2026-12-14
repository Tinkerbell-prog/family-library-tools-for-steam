/* Family Library Tools for Steam: user settings (options page), in chrome.storage.local.
 * Every setting is off unless the user turns it on. */
export const SETTINGS = {
  backgroundLibrary: 'backgroundLibrary',  // load the family library when the browser starts
  backgroundSizes: 'backgroundSizes',      // look up install sizes in the background
};

/** @returns {Promise<{ backgroundLibrary: boolean, backgroundSizes: boolean }>} */
export async function getSettings() {
  let stored = {};
  try { stored = await chrome.storage.local.get(Object.values(SETTINGS)); } catch (_) { /* defaults */ }
  return Object.fromEntries(Object.entries(SETTINGS).map(([name, key]) => [name, stored[key] === true]));
}

export async function setSetting(name, on) {
  await chrome.storage.local.set({ [SETTINGS[name]]: on === true });
}
