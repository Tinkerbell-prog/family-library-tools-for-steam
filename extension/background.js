/* Family Library Tools for Steam: background script.
 * Opens the library page from the toolbar icon or the button on Steam pages. Two optional
 * features, both off unless turned on in the extension's options page:
 *
 * - Library at startup: when the browser starts, load the family library and keep it in
 *   memory-only session storage, so the library page opens instantly.
 * - Background sizes: about a minute after the browser starts, an alarm wakes this script once
 *   a minute to look up a short batch of install sizes, slower than the library page does, most
 *   copies first. It stops when every game is cached, and steps aside while the library page is
 *   doing its own lookups so the two never add up past Steam's rate limit. */
import {
  createFetchAdapter, createFamilyClient, createSizeService, sizePrefetchOrder,
  ApiError, RateLimitedError, NotInFamilyError,
} from './core/index.js';
import { loadSizeCache, saveSizeCache, PAGE_LOOKUP_KEY } from './size-store.js';
import { readCookieSession } from './cookie-session.js';
import { getSettings } from './settings.js';
import { readLibraryCache, writeLibraryCache, clearLibraryCache } from './library-cache.js';

const LIBRARY_URL = chrome.runtime.getURL('library.html');
const http = createFetchAdapter();
const family = createFamilyClient(http);
const memory = () => chrome.storage.session;

function openLibrary() {
  chrome.tabs.create({ url: LIBRARY_URL });
}

chrome.action.onClicked.addListener(openLibrary);

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === 'openLibrary') openLibrary();
  // The library page loaded: rebuild the size queue so it includes new games.
  if (msg.type === 'prefetchSizes') memory().remove(QUEUE_KEY).then(schedulePrefetch);
  if (msg.type === 'settingsChanged') applySettings({ loadLibraryNow: true });
});

chrome.runtime.onStartup.addListener(() => applySettings({ loadLibraryNow: true }));
chrome.runtime.onInstalled.addListener(() => applySettings({ loadLibraryNow: false }));

async function applySettings({ loadLibraryNow }) {
  const s = await getSettings();
  if (!s.backgroundLibrary) await clearLibraryCache();
  else if (loadLibraryNow) await preloadLibrary();
  await schedulePrefetch();
}

// ---------------------------------------------------------------- library at startup
async function preloadLibrary() {
  try {
    const session = await readCookieSession();
    if (!session || await readLibraryCache(session.steamid)) return;
    await writeLibraryCache(session.steamid, await family.loadLibrary(session));
  } catch (_) { /* not signed in, expired or offline: the page loads it normally */ }
}

// ---------------------------------------------------------------- background sizes
const ALARM = 'prefetch-sizes';
const BATCH_MS = 25_000;         // work per wake; stays under the 30 s background idle limit
const GAP_MS = 2500;             // about 10 lookups a minute, a quarter of Steam's limit
const PAGE_ACTIVE_MS = 15_000;   // the library page looked something up this recently: skip
const RATE_LIMIT_PAUSE_MS = 15 * 60_000;
// chrome.storage.session (memory only, cleared when the browser closes)
const QUEUE_KEY = 'sizePrefetchQueue';
const PAUSE_KEY = 'sizePrefetchPausedUntil';

async function schedulePrefetch() {
  if (!(await getSettings()).backgroundSizes) { stopPrefetch(); return; }
  chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 1 });
}

function stopPrefetch() {
  chrome.alarms.clear(ALARM);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) return prefetchBatch();
});

let running = false;

async function pageIsLooking() {
  const at = (await memory().get(PAGE_LOOKUP_KEY))[PAGE_LOOKUP_KEY] || 0;
  return Date.now() - at < PAGE_ACTIVE_MS;
}

async function prefetchBatch() {
  if (running) return;
  running = true;
  try {
    if (!(await getSettings()).backgroundSizes) { stopPrefetch(); return; }
    const stored = await memory().get([QUEUE_KEY, PAUSE_KEY]);
    if ((stored[PAUSE_KEY] || 0) > Date.now() || await pageIsLooking()) return;

    const session = await readCookieSession();
    if (!session) { stopPrefetch(); return; }  // not signed in; opening the library page restarts this

    const sizes = createSizeService({
      http, gapMs: GAP_MS, initial: await loadSizeCache(), onChange: saveSizeCache,
    });

    let queue = stored[QUEUE_KEY];
    if (!Array.isArray(queue)) {
      // Use the library loaded at startup if there is one; otherwise just the game list.
      const lib = await readLibraryCache(session.steamid);
      let apps = lib?.apps;
      if (!apps) {
        const group = await family.getFamilyGroup(session);
        apps = await family.getSharedApps(session, group.groupId);
      }
      queue = sizePrefetchOrder(apps, sizes.known);
      await memory().set({ [QUEUE_KEY]: queue });
    }

    const end = Date.now() + BATCH_MS;
    while (queue.length && Date.now() + GAP_MS < end) {
      if (await pageIsLooking()) break;
      await sizes.lookup(queue[0]);
      queue = queue.slice(1);
      await memory().set({ [QUEUE_KEY]: queue });
    }
    if (!queue.length) stopPrefetch();
  } catch (e) {
    if (e instanceof RateLimitedError) {
      await memory().set({ [PAUSE_KEY]: Date.now() + RATE_LIMIT_PAUSE_MS });
    } else if (e instanceof NotInFamilyError || (e instanceof ApiError && e.isAuthError)) {
      stopPrefetch();
    }
    // Anything else (a network blip): try again on the next wake.
  } finally {
    running = false;
  }
}
