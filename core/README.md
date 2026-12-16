# Core

The extension's Steam logic. Plain ES modules with no dependencies and no browser-extension or
DOM APIs, so the same files run in the extension and in Node for the unit tests.

| Module | What it does |
| --- | --- |
| `session.js` | Parse a `steamLoginSecure` value or access token into `{ steamid, token }` |
| `http.js` | Default `fetch` adapter. Callers can pass their own `{ fetchJson, fetchText }` instead |
| `family-api.js` | Family group, shared library and member names, combined by `loadLibrary()`. `mapSharedApp` turns a raw app into a `FamilyApp` (dates, the signed-in user's playtime, `excluded` and its reason) |
| `sizes.js` | Listed install size and store categories from store `appdetails` (one request gives both), with throttling, one request at a time, and a cache the caller persists. Also `mergeSizeEntries` (combine caches written from two places) and `sizePrefetchOrder` (what to look up ahead of time, most copies first) |
| `filters.js` | Filter by copies / search / owners / play history / multiplayer (`matchesMultiplayer`, `needsCategories`), an `appids` list, sort (including by date added), summary counts, `isNew`. Games that can't be borrowed are hidden unless `excluded` is `'show'` or `'only'` (see `byAvailability`) |
| `picker.js` | Random pick with an optional size limit |
| `csv.js` | CSV export |
| `store-badge.js` | `familyStatusFor`, `familyBadgeText` and `bundleBadge`: the copy counts and owners to add to Steam's family banner and to the family tag on collection and bundle purchase boxes |
| `whats-new.js` | `newSince` (games that joined since a saved timestamp, from Steam's latest-copy dates), `seenMark` (the timestamp to save next) and `badgeText` (a toolbar count) |
| `errors.js` | `ApiError`, `RateLimitedError`, `NotInFamilyError` |

Import everything from `index.js`.

## Usage

```js
import { createFetchAdapter, createFamilyClient, createSizeService, filterApps, pickRandomApp } from './core/index.js';

const http = createFetchAdapter();                 // or your own { fetchJson, fetchText }
const family = createFamilyClient(http);
const sizes = createSizeService({ http, initial: savedEntries, onChange: save });

const lib = await family.loadLibrary(session);     // session = { steamid, token }
const shown = filterApps(lib.apps, { mode: 'gte', n: 2, ownerIds: null });
const { app } = await pickRandomApp(shown, { maxGb: 5, sizes });
```

The caller provides:
- **The session.** The extension reads the `steamLoginSecure` cookie.
- **HTTP.** `createFetchAdapter()` works wherever `fetch` can reach Steam.
- **Size cache storage.** Pass saved entries as `initial` and persist them in `onChange`.

## Design

- Environment-neutral: no `chrome.*`, no `document` or `window`, no `DOMParser`, and no imports
  from outside this folder. The build copies this folder into the extension package.
- Tests live in `core/test/`. Run them with `npm test`.
