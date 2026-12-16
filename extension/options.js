/* Family Library Tools for Steam: options page. */
import { getSettings, setSetting } from './settings.js';
import { loadSizeCache, clearSizeCache } from './size-store.js';

const saved = document.getElementById('saved');

const library = document.getElementById('backgroundLibrary');
const sizes = document.getElementById('backgroundSizes');
const newGames = document.getElementById('backgroundNew');

// Background sizes need the library loaded at startup: grey them out without it.
function syncSizes() {
  sizes.disabled = !library.checked;
  if (!library.checked) sizes.checked = false;
}

const settings = await getSettings();
library.checked = settings.backgroundLibrary;
sizes.checked = settings.backgroundSizes;
newGames.checked = settings.backgroundNew;
syncSizes();

async function save() {
  syncSizes();
  await setSetting('backgroundLibrary', library.checked);
  await setSetting('backgroundSizes', sizes.checked);
  await setSetting('backgroundNew', newGames.checked);
  chrome.runtime.sendMessage({ type: 'settingsChanged' }).catch(() => { /* background asleep */ });
  saved.textContent = 'Saved.';
}
library.addEventListener('change', save);
sizes.addEventListener('change', save);
newGames.addEventListener('change', save);

// ---------------------------------------------------------------- saved sizes
const clearBtn = document.getElementById('clear-sizes');
const sizeCount = document.getElementById('size-count');

async function showSizeCount() {
  const n = Object.keys(await loadSizeCache()).length;
  sizeCount.textContent = n === 1 ? '1 game saved.' : `${n} games saved.`;
  clearBtn.disabled = n === 0;
}

clearBtn.addEventListener('click', async () => {
  await clearSizeCache();
  // Rebuild the background lookup list so it starts over, if that option is on.
  chrome.runtime.sendMessage({ type: 'prefetchSizes' }).catch(() => { /* background asleep */ });
  await showSizeCount();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.sizeCache) showSizeCount();
});
showSizeCount();
