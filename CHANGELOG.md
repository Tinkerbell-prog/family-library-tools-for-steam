# Changelog

## Unreleased
- CSV export: a game or member name that starts with `=`, `+`, `-` or `@` now gets a leading `'`, so
  spreadsheet apps show it as text instead of running it as a formula.

## 1.2.0 (2026-12-15)
- New "Narrow by number of players" filter: Multiplayer, Co-op, and One copy is enough (split screen
  or Remote Play Together), from each game's store page. Checked options add up, like the owner list.
  Hover an option to see what it covers. Games are checked only when you use it, about one every
  two seconds, games with the most copies first, and saved with install sizes, so each lookup also
  fills in the game's size.
- On a store page, Steam's "A member of your Steam Family already owns this game" banner now also
  says how many copies your family has and who owns them, for example "2 copies (Ana, Ben)", or why
  the game can't be borrowed. On collections and bundles, the "In Steam Family Library" tag shows
  the range of copies, and hovering it lists each game. Steam doesn't list DLC in the family
  library, so DLC isn't counted. The library is loaded at most once an hour for this and kept in
  memory only.
- Games added to the family library in the last 14 days get a "New" tag, including when someone
  buys another copy. Each game shows when its latest copy was added. New "Recently added" sort.
- The library page says how many games joined your family library since your last visit, with a
  link to show just those. It stays until you dismiss it. Only two dates per family are saved (the
  newest game you've dismissed and the newest the page has shown you), not a list of games. A game
  that becomes borrowable without a purchase, for example when someone joins the family, keeps its
  old date and isn't counted.
- New optional setting, off by default: "Check for new family games in the background". Shortly
  after the browser starts and then every 6 hours, the family's game list is checked, and the
  number of games the library page hasn't shown you yet appears on the toolbar icon. Opening the
  page clears it.
- New "Narrow by availability" filter: "Can be borrowed" and "Can't be borrowed". Games that can't
  be borrowed are dimmed and say why, for example free to play, or the publisher doesn't allow
  sharing.
- New "Never played by you" and "Played by you" filters.
- CSV export adds columns at the end: date added, your playtime in hours, whether the game can be
  borrowed and why not. The export follows the availability filter.
- Fixed: free to play games (Team Fortress 2, THE FINALS and others) were listed, counted as copies
  and could be picked, even though they can't be borrowed. They're now hidden by default.
- Fixed: game images on the library page flickered each time install sizes filled in.

## 1.1.0 (2026-12-15)
- The library page now looks like the Steam store's search page, matching the Millennium plugin:
  game rows on the left with a search bar and a Sort by menu, and folding filter blocks on the right
  for the picker, copy counts, owners and install sizes. Clicking a game row opens its store page.
- The owner filter works like the store's tag filters: with nothing checked you see every game,
  and checking members narrows to games any of them own.
- "Clear saved sizes" is now also in the Install sizes block on the library page.
- The settings page and the Family Library button on Steam pages use the same store look.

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
