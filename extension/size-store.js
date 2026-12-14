/* Family Library Tools for Steam: install-size cache in chrome.storage.local.
 * Shared by the library page and the background prefetch, which both write to it, so every
 * save merges with what is already stored instead of replacing it. */
import { mergeSizeEntries } from './core/index.js';

export const SIZE_CACHE_KEY = 'sizeCache';
// When the user last cleared the cache. Sizes looked up before then are never saved again,
// so a page or background task still holding old sizes in memory can't bring them back.
export const SIZE_CLEARED_KEY = 'sizeCacheClearedAt';
// chrome.storage.session (memory only, cleared when the browser closes)
export const PAGE_LOOKUP_KEY = 'sizePageLookupAt';  // when the page last looked a size up itself

export async function loadSizeCache() {
  try { return (await chrome.storage.local.get(SIZE_CACHE_KEY))[SIZE_CACHE_KEY] || {}; }
  catch (_) { return {}; }
}

let pending = Promise.resolve();
/** Merge entries into the stored cache. Saves run one at a time. */
export function saveSizeCache(entries) {
  pending = pending.then(async () => {
    const stored = await chrome.storage.local.get([SIZE_CACHE_KEY, SIZE_CLEARED_KEY]);
    const clearedAt = stored[SIZE_CLEARED_KEY] || 0;
    const merged = mergeSizeEntries(stored[SIZE_CACHE_KEY], entries);
    for (const [id, e] of Object.entries(merged)) if (e.t <= clearedAt) delete merged[id];
    await chrome.storage.local.set({ [SIZE_CACHE_KEY]: merged });
  }).catch(() => { /* ignore storage errors */ });
  return pending;
}

/** Forget every saved size. */
export async function clearSizeCache() {
  await chrome.storage.local.set({ [SIZE_CLEARED_KEY]: Date.now() });
  await chrome.storage.local.remove(SIZE_CACHE_KEY);
}

