// Family Library Tools for Steam: shared core.
// Pure ES modules with no browser-extension or Steam-client APIs, so the same files run in
// the browser extension, the Millennium plugin and Node (for tests).
// Hosts supply their own HTTP adapter (see http.js) and storage for the size cache.

export { ApiError, RateLimitedError, NotInFamilyError } from './errors.js';
export { createFetchAdapter } from './http.js';
export { parseLoginValue, tokenExpiry } from './session.js';
export {
  createFamilyClient, parseProfileName, mapSharedApp, excludeReasonText,
  EXCLUDE_REASONS, EXCLUDE_REASON_FALLBACK, FAMILY_API,
} from './family-api.js';
export {
  createSizeService, parseStorageGb, gbFromAppDetails, catsFromAppDetails, formatSize, mergeSizeEntries, sizePrefetchOrder,
  SIZE_TTL_MS, SIZE_REQUEST_GAP_MS,
} from './sizes.js';
export {
  filterApps, byAvailability, sortApps, copySummary, ownerCounts, isNew, hasPlayed, NEW_DAYS,
  matchesMultiplayer, needsCategories, multiplayerCandidates, MULTIPLAYER_CATEGORIES,
} from './filters.js';
export { pickRandomApp, shuffled, PICK_MAX_LOOKUPS } from './picker.js';
export { toCsv } from './csv.js';
export { newSince, seenMark, badgeText } from './whats-new.js';
export { familyStatusFor, familyBadgeText, bundleBadge, DLC_NOTE } from './store-badge.js';
