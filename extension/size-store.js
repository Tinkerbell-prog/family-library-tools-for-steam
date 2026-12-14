/* Family Library Tools for Steam: install-size cache in chrome.storage.local.
 * Shared by the library page and the background prefetch, which both write to it, so every
 * save merges with what is already stored instead of replacing it. */
import { mergeSizeEntries } from './core/index.js';

export const SIZE_CACHE_KEY = 'sizeCache';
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
    const merged = mergeSizeEntries(await loadSizeCache(), entries);
    await chrome.storage.local.set({ [SIZE_CACHE_KEY]: merged });
  }).catch(() => { /* ignore storage errors */ });
  return pending;
}

