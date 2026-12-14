# Changelog

## 1.0.1 (2026-12-14)
- Member names with quotes, ampersands or other special characters now show correctly (for example `"Doc" Brown` instead of `&quot;Doc&quot; Brown`).

## 1.0.0 (2026-12-14)
First release.
- Copy counts: how many family members own each game.
- Filters: copies at least, exactly or at most N, name search, and an "Owned by" member checklist.
- Sorting and CSV export.
- Random game picker over the current results, with an optional max install size (off by default, 5 GB).
- Install sizes from each game's listed storage requirement, sortable and cached for 30 days.
- Settings page with two optional background features, both off by default: load the family library when the browser starts (kept in memory only), and look up install sizes ahead of time, most copies first, at a gentle pace.
- Signing out of Steam stops background loading and clears the library from memory. The library page continues on its own once you sign in.
- A "Clear saved sizes" button in Settings.
- Reads the Steam login cookie directly, with a manual paste fallback.
- Link to the support page.
