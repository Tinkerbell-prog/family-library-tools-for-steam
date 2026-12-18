/* Family Library Tools for Steam: background script.
 * Opens the library page from the toolbar icon or the button on Steam pages. Three optional
 * features, all off unless turned on in the extension's options page:
 *
 * - Library at startup: when the browser starts, load the family library and keep it in
 *   memory-only session storage, so the library page opens instantly.
 * - Background sizes: about a minute after the browser starts, an alarm wakes this script once
 *   a minute to look up a short batch of install sizes, slower than the library page does, most
 *   copies first. It stops when every game is cached, and steps aside while the library page is
 *   doing its own lookups so the two never add up past Steam's rate limit.
 * - New games: shortly after the browser starts, then every 6 hours, load the family's game
 *   list (two requests, no names or sizes) and show how many games joined since the last
 *   visit to the library page as a count on the toolbar icon.
 *
 * The first two stop, and the library and queue held in memory are cleared, when the user signs out of
 * Steam on both the store and the community site.
 *
 * It also answers store pages that show Steam's family markers (the "A member of your Steam
 * Family already owns this game" banner and the "In Steam Family Library" tag on purchase boxes)
 * with the copy counts and owners to add to them. */
import {
  createFetchAdapter, createFamilyClient, createSizeService, sizePrefetchOrder,
  ApiError, RateLimitedError, NotInFamilyError, familyStatusFor, familyBadgeText, bundleBadge,
  mapSharedApp, newSince, seenMark, badgeText,
} from './core/index.js';
import { loadSizeCache, saveSizeCache, PAGE_LOOKUP_KEY } from './size-store.js';
import { readCookieSession } from './cookie-session.js';
import { getSettings } from './settings.js';
import { readLibraryCache, writeLibraryCache, clearLibraryCache } from './library-cache.js';
import { readCountFrom, writeLastVisit, setToolbarCount } from './last-visit.js';

const LIBRARY_URL = chrome.runtime.getURL('library.html');
const http = createFetchAdapter();
const family = createFamilyClient(http);
const memory = () => chrome.storage.session;

function openLibrary() {
  chrome.tabs.create({ url: LIBRARY_URL });
}

chrome.action.onClicked.addListener(openLibrary);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'familyStatus') {
    familyStatus(msg.appid).then(sendResponse, () => sendResponse(null));
    return true;  // answers later
  }
  if (msg.type === 'bundleStatus') {
    bundleStatus(msg.items).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg.type === 'openLibrary') openLibrary();
  // The library page loaded: rebuild the size queue so it includes new games.
  if (msg.type === 'prefetchSizes') memory().remove(QUEUE_KEY).then(schedulePrefetch);
  if (msg.type === 'settingsChanged') applySettings({ loadLibraryNow: true, checkNewSoon: true });
});

chrome.runtime.onStartup.addListener(() => applySettings({ loadLibraryNow: true, checkNewSoon: true }));
chrome.runtime.onInstalled.addListener(() => applySettings({ loadLibraryNow: false }));

async function applySettings({ loadLibraryNow, checkNewSoon = false }) {
  const s = await getSettings();
  // With the setting off the library stays for store pages and the new games check, which reuse it
  // for an hour; the library page won't open with it.
  if (s.backgroundLibrary && loadLibraryNow) await preloadLibrary();
  await schedulePrefetch();
  await scheduleNewCheck({ soon: checkNewSoon });
}

// ---------------------------------------------------------------- sign-in and sign-out
// Steam keeps a login cookie on both the store and the community site, and either one is
// enough. When the last one goes away (signed out), stop background work and forget the
// library and size queue held in memory. The settings stay as they are, so signing back in
// starts things again.
const LOGIN_COOKIE = 'steamLoginSecure';

chrome.cookies.onChanged.addListener(({ cookie, removed, cause }) => {
  if (cookie.name !== LOGIN_COOKIE) return;
  // A replaced cookie arrives as a removal followed by the new value; act on the new value.
  if (removed && cause === 'overwrite') return;
  return onLoginCookieChanged();
});

// Don't trust the event itself: on sign-out Steam may delete the cookie or replace it with
// a value that isn't a login. Check what is actually there now.
async function onLoginCookieChanged() {
  if (!(await readCookieSession())) {
    stopPrefetch();
    await clearLibraryCache();
    await memory().remove(QUEUE_KEY);
    await setToolbarCount('');  // the new games check skips itself until someone signs in
    return;
  }
  await memory().remove(QUEUE_KEY);  // possibly a different account: rebuild the size queue
  await applySettings({ loadLibraryNow: true });
}

// ---------------------------------------------------------------- store page banner
// Kept in memory-only session storage and reused for an hour, so browsing the store loads
// the library at most once an hour. Several tabs asking at once share one load.
const BANNER_LIBRARY_MAX_AGE_MS = 60 * 60 * 1000;
let bannerLoad = null;

async function libraryForBanner() {
  const session = await readCookieSession();
  if (!session) return null;
  const cached = await readLibraryCache(session.steamid, { maxAgeMs: BANNER_LIBRARY_MAX_AGE_MS });
  if (cached) return cached;
  bannerLoad ??= family.loadLibrary(session)
    .then(async (lib) => { await writeLibraryCache(session.steamid, lib); return lib; })
    .finally(() => { bannerLoad = null; });
  return bannerLoad;
}

/** What to add to Steam's family banner for this game, or null for nothing. */
async function familyStatus(appid) {
  if (!/^\d+$/.test(String(appid))) return null;
  try {
    const status = familyStatusFor(await libraryForBanner(), appid);
    const text = familyBadgeText(status);
    return text ? { ...status, text } : null;
  } catch (_) { return null; }  // signed out, expired, not in a family or offline: add nothing
}

/** Copy range and per-item lines for a purchase box's family tag, or null for nothing. */
async function bundleStatus(items) {
  if (!Array.isArray(items)) return null;
  const clean = items
    .filter((i) => /^\d+$/.test(String(i?.appid)))
    .slice(0, 50)
    .map((i) => ({ appid: Number(i.appid), name: String(i.name ?? '').slice(0, 200) }));
  if (clean.length < 2) return null;
  try { return bundleBadge(await libraryForBanner(), clean); }
  catch (_) { return null; }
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
  if (alarm.name === NEW_ALARM) return checkNewGames();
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

// ---------------------------------------------------------------- new games
// The library page saves when you last looked (see last-visit.js) and clears the count when it
// opens. The count is games newer than the last time the page showed them, so it doesn't come
// back for games you've seen but not dismissed. Signed out, expired or offline: skip and try next time.
const NEW_ALARM = 'check-new-games';
const NEW_PERIOD_MIN = 6 * 60;

async function scheduleNewCheck({ soon = false } = {}) {
  if (!(await getSettings()).backgroundNew) {
    chrome.alarms.clear(NEW_ALARM);
    await setToolbarCount('');
    return;
  }
  // Keep a running schedule unless asked to check soon (browser start, setting turned on).
  if (soon || !(await chrome.alarms.get(NEW_ALARM))) {
    chrome.alarms.create(NEW_ALARM, { delayInMinutes: 1, periodInMinutes: NEW_PERIOD_MIN });
  }
}

async function checkNewGames() {
  try {
    if (!(await getSettings()).backgroundNew) { await scheduleNewCheck(); return; }
    const session = await readCookieSession();
    if (!session) return;
    // A library loaded within the hour (store pages, startup) will do; otherwise just the game list.
    const lib = await readLibraryCache(session.steamid, { maxAgeMs: BANNER_LIBRARY_MAX_AGE_MS });
    let groupId = lib?.groupId, apps = lib?.apps;
    if (!lib) {
      groupId = (await family.getFamilyGroup(session)).groupId;
      apps = (await family.getSharedApps(session, groupId)).map((a) => mapSharedApp(a));
    }
    const seen = await readCountFrom(groupId);
    if (seen === null) {
      // First check for this family: start counting from here, so nobody gets "400 new games".
      await writeLastVisit(groupId, seenMark(apps) ?? Date.now());
      await setToolbarCount('');
      return;
    }
    await setToolbarCount(badgeText(newSince(apps, seen).length));
  } catch (_) { /* try again next time */ }
}
