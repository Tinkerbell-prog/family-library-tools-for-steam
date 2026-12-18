# Family Library Tools for Steam

An unofficial browser extension that helps your Steam Family find a game everyone can play
together.

In a Steam Family, each copy of a game can only be played by one person at a time. So when the
family, or a group of friends, wants to jump into something together, the real question is which
games you own enough copies of.

- **See how many copies you have.** Every game in your family library shows how many members own
  it, so the ones with enough copies for your group stand out.
- **Narrow it down.** Show only games with enough copies for everyone playing, search by name,
  stick to games owned by certain family members, or find the ones you've never played.
- **Find something to play together.** Filter to multiplayer or co-op games, or to games where one
  copy is enough (split screen or Remote Play Together).
- **See what's new.** Recently added games are tagged, and the page tells you which games joined
  since your last visit. Optionally, the toolbar icon shows the count too.
- **Copy counts on the Steam store.** When Steam says a family member already owns a game, the
  extension adds how many copies your family has and who owns them, so you know before buying
  another one. Games that can't be borrowed say why.
- **Let it pick for you.** Can't decide? The random picker chooses a game from your list. Turn on
  the install size limit to keep it to quick downloads, so nobody is stuck waiting before the
  fun starts.
- **Sort by size or export.** Sort the list by install size, or download it as a CSV file.

![The Family Library Tools page showing copy counts, filters, a random pick and the game list](docs/images/screenshot.png)

Works in Chrome, Brave, Edge and Firefox. Open it from the toolbar icon or the **Family Library**
button it adds to Steam's web pages.

The same tools are available as a [Millennium plugin](https://github.com/tinkerbell-prog/family-library-tools-for-steam-millennium)
for the Steam desktop client. Both are built on the same shared code.

Family Library Tools is not affiliated with or endorsed by Valve or Steam.

## Support

The extension is free with every feature included. If it saved your family a duplicate purchase,
you can support it on the [support page](https://tinkerbell-prog.github.io/family-library-tools-for-steam/).

## Privacy and permissions

No servers, no analytics, no ads and no remote code. The extension talks only to Steam, and your
login never leaves Steam's own domains. Full details are in the
[privacy policy](https://tinkerbell-prog.github.io/family-library-tools-for-steam/privacy.html).

| Permission | Why it's needed |
| --- | --- |
| `alarms` | Paces background size lookups and the check for new games, only if you turn them on in Settings. |
| `cookies` | Reads your own `steamLoginSecure` cookie so it can ask Steam for your family library as you. |
| `storage` | Caches install sizes and saves your settings and last visit on your device. Your login is never stored. |
| `api.steampowered.com` | Steam's family library API: your family group, shared games and who owns them. |
| `store.steampowered.com` | Game details, used for install sizes and the multiplayer filter. |
| `steamcommunity.com` | Family members' display names. |

The content script adds the **Family Library** button to Steam pages. On store pages it also adds
copy counts and owners to Steam's own family markers: the "A member of your Steam Family already
owns this game" banner, and the "In Steam Family Library" tag on collections and bundles. It reads
only the page address, whether those markers are there, and which games a purchase box includes.
To answer store pages, your family library is loaded at most once an hour and kept in memory only,
never written to disk. A library the library page has just loaded is reused, so the page and store
pages share one copy. Steam doesn't list DLC in the family library, so DLC isn't counted.

## How it works and known limits

- Steam's family library endpoints (`IFamilyGroupsService`) are undocumented, so Valve can change
  them without notice, as happened with the December 2026 store redesign.
- Install sizes come from each game's listed storage requirement, because the family API has no
  size data. They are estimates, and some games list none. Steam allows roughly 200 lookups per
  5 minutes, so lookups are spaced 1.6 s apart and cached for 30 days.
- The library page notes games that joined since your last visit. It saves two dates per family
  (the newest game you've dismissed and the newest it has shown you), not a list of games. Steam gives each game the date
  of its latest copy, so a new copy of a game you already had counts too, and a game that becomes
  borrowable without a purchase (for example when someone joins the family) doesn't.
- Three optional background features live in **Settings** (the link at the top of the library page,
  or the extension's options in your browser's extension list). All are off by default:
  - **Load my family library when the browser starts**, so the library page opens instantly. The
    library is kept in memory only and cleared when the browser closes.
  - **Look up install sizes in the background.** Needs the library option. About a minute after
    the browser starts, missing sizes for the preloaded library are looked up at about 10 a minute,
    most copies first, until every game is cached. It pauses while the library page is loading
    sizes itself.
  - **Check for new family games in the background.** Shortly after the browser starts and then
    every 6 hours, it loads the family's game list (two requests) and shows how many games the
    library page hasn't shown you yet on the toolbar icon. Opening the library page clears it.

  Signing out of Steam stops them and clears the library from memory. Settings also has a
  **Clear saved sizes** button. The cache is public store data that websites can't read, but its
  list of games reflects your family's library.
- If the login cookie can't be read, the page lets you paste it instead. The pasted value is kept
  in memory for that tab only and never stored.

## Build from source

Needs Node 20 or newer and `zip`. There are no npm dependencies.

```sh
npm test         # unit tests
npm run build    # builds dist/extension and the store package
```

`dist/family-library-tools-for-steam-vX.Y.Z.zip` is the package uploaded to the stores. To try the
build unpacked:

- **Chrome, Brave or Edge:** open the extensions page, turn on Developer mode, choose
  **Load unpacked** and select `dist/extension`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and
  select `dist/extension/manifest.json`.

An optional browser test runs the built extension against mocked Steam responses (no account needed):

```sh
pip install playwright && python -m playwright install chromium
npm run build && python tests/e2e/test_extension.py
```

## Project layout

```
core/         Steam logic as plain ES modules with no dependencies (see core/README.md)
extension/    The browser extension: manifest, pages, toolbar and content button
docs/         Support page and privacy policy (GitHub Pages)
scripts/      Build and versioning helpers
tests/e2e/    Browser test with mocked Steam responses
```

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
