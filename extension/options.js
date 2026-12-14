/* Family Library Tools for Steam: options page. */
import { getSettings, setSetting } from './settings.js';

const saved = document.getElementById('saved');

const settings = await getSettings();
for (const [name, on] of Object.entries(settings)) {
  const box = document.getElementById(name);
  box.checked = on;
  box.addEventListener('change', async () => {
    await setSetting(name, box.checked);
    chrome.runtime.sendMessage({ type: 'settingsChanged' }).catch(() => { /* background asleep */ });
    saved.textContent = 'Saved.';
  });
}
