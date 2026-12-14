# Family Library Tools for Steam

An unofficial browser extension for Steam Families. It shows how many copies of each game your
family owns, so you can see what you can play together at the same time.

- **Copy counts:** how many family members own each game. Each copy is one license, so one player at a time.
- **Filters:** copies at least, exactly or at most N, name search, and an owner checklist (click **Owned by**).
- **Random picker:** picks a game from the current results, with an optional max install size.
- **Install sizes:** each game's listed storage requirement, sortable and cached on your device.
- **CSV export** of the current results.

Works in Chrome, Brave, Edge and Firefox. Open it from the toolbar icon or the **Family Library**
button it adds to Steam's web pages.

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
| `cookies` | Reads your own `steamLoginSecure` cookie so it can ask Steam for your family library as you. |
| `storage` | Caches install sizes on your device. Your login is never stored. |
| `api.steampowered.com` | Steam's family library API: your family group, shared games and who owns them. |
| `store.steampowered.com` | Game details, used for install sizes. |
| `steamcommunity.com` | Family members' display names. |

The content script only adds the **Family Library** button to Steam pages. It reads nothing from them.

## How it works and known limits

- Steam's family library endpoints (`IFamilyGroupsService`) are undocumented, so Valve can change
  them without notice, as happened with the December 2026 store redesign.
- Install sizes come from each game's listed storage requirement, because the family API has no
  size data. They are estimates, and some games list none. Steam allows roughly 200 lookups per
  5 minutes, so lookups are spaced 1.6 s apart and cached for 30 days.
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
