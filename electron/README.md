# ScholarCal desktop app

The desktop app is a native shell (Electron) around https://scholarcal.com/dashboard.
It bundles the tray companion (`../companion`, started as `ScholarCal --scholarcal-companion`).

## What needs an update

| Change | Reaches users |
| --- | --- |
| UI, pages, API, anything deployed to scholarcal.com (including the companion's `/companion` page) | **Synced**: on the next web deploy, no update |
| `electron/`, the companion's main process (`companion/*.js`), entitlements, icons, Electron version | New desktop release (tag `v*`) |

`GET https://scholarcal.com/api/desktop/version[?current=1.0.1]` reports
`{ latest, minimum, notes, ui: "synced", download_urls, release_page, status }`.
`latest`/`minimum` come from `lib/desktop/release.json` (the release workflow bumps it) and
can be overridden in Vercel with `DESKTOP_LATEST_VERSION` / `DESKTOP_MINIMUM_VERSION` /
`DESKTOP_RELEASE_NOTES`. Raising `minimum` forces every older install to update.

## In-app updates (`updater.js`)

- Checks the version endpoint on launch and every 6 hours.
- electron-updater downloads in the background from `https://scholarcal.com/api/desktop/feed`
  (a generic feed the server builds from GitHub Releases with `DESKTOP_RELEASES_TOKEN`,
  because the repo is private). Quitting with a downloaded update installs it, unless the
  companion is still running (it may be recording); then the update waits for the next launch
  or an explicit Restart.
- Shows a small non-blocking **Update ready — Restart** prompt once per version.
- Below `minimum`: a blocking prompt (restarts as soon as the update has downloaded, or opens
  this machine's installer for the current release when the app cannot update itself).
- Before an explicit Restart it sends the companion `{ quitForUpdate }` (the companion stops and
  saves any recording, then quits) and waits; it never installs over a running companion. The
  CLI and install.sh do the same; companions from 1.0.0/1.0.1 predate this, so for those they ask
  you to choose **Quit companion** and wait.
- The companion's **Restart to update** item (`companion/updates.js`) writes a request to
  `<appData>/ScholarCal Updates/`, or starts the app with `--scholarcal-update` if it is closed.
  Wiring the item into the tray menu is one line in `companion/controller.js`:
  `...require('./updates').menuItems()` in the template, and
  `require('./updates').onChange(rebuild)` to refresh it.
- Development runs (`npm start`) never self-update; set `SCHOLARCAL_UPDATER=1` to try it.

**Signing.** macOS installs updates in place only for Developer ID signed and notarized builds
(Squirrel.Mac checks the signature). The release workflow refuses to build unsigned macOS apps.
An unsigned or ad-hoc build still checks and prompts, and offers **Download** (opens the release
page) instead of installing silently. Windows installers update without a certificate but show
SmartScreen warnings until `WIN_CSC_LINK` is set. Builds 1.0.x predate the updater, so each
existing install needs one manual install of the first release that contains it.

## CLI: `scholarcal-desktop`

```sh
npm run desktop -- status            # or: node scripts/scholarcal-desktop.mjs status
npm run desktop -- update            # download, verify sha512, quit companion + app, replace, relaunch
npm run desktop -- update --dry-run  # stop after the verified download
npm run desktop -- dev-install .     # build electron/ (with the bundled companion) from this checkout and install it
npm run desktop -- restart           # restart the app; the companion comes back after sign-in
npx scholarcal-desktop@latest update # once packages/scholarcal-desktop-cli is published to npm
```

Options: `--server <url>` (or `SCHOLARCAL_URL`), `--arch arm64|x64`, `--dest <path>`,
`--json` (status), `--force` (update even when current), `--no-relaunch`, `--unsigned`
(dev-install without a signing identity), `--companion` (dev-install also builds the standalone
companion), `--skip-npm-ci`. `update` installs into `/Applications/ScholarCal.app` on macOS
(or the existing install) and runs the NSIS installer silently (`/S`) on Windows.
`dev-install` replaces what the manual Mac test build in `~/hermes-build/sc` did: on macOS it
installs to `/Applications/ScholarCal.app` (`--dest` to change), on Windows to
`%LOCALAPPDATA%\Programs\ScholarCal-dev` so the real install and its updater are untouched.

## One-line installs

- macOS: `curl -fsSL https://scholarcal.com/install.sh | sh` (run again to update)
- Homebrew: `brew install --cask ethanrxla/scholarcal/scholarcal`, then `brew upgrade --cask scholarcal`
  (the cask sets `auto_updates true`, so a plain `brew upgrade` skips it unless you pass `--greedy`)
- Windows: `npx scholarcal-desktop@latest update`, or winget once the manifests are submitted
  (`packaging/winget`)

## Releasing

Push a tag: `git tag v1.2.0 && git push origin v1.2.0`. The **Desktop release** workflow
(`.github/workflows/desktop-release.yml`) builds signed + notarized macOS arm64 and x64,
Windows (x64 + arm64 NSIS) and Linux, publishes them with `latest*.yml` to the GitHub
Release, updates the Homebrew tap, renders winget manifests, and bumps `electron/package.json`
and `lib/desktop/release.json` on main (whose deploy makes installs see the update). Run it
manually with a `minimum` to force older installs to update. Secrets are listed at the top of
the workflow.
