# scholarcal-desktop

Install, update and restart the ScholarCal desktop app (macOS and Windows).

```sh
npx scholarcal-desktop@latest status
npx scholarcal-desktop@latest update
npx scholarcal-desktop@latest restart
npx scholarcal-desktop@latest dev-install ~/code/smartcalendar   # developers
```

- `status`: installed versions and locations, running app/companion processes, the latest
  release and whether an update is needed (`--json` for scripts).
- `update`: reads the release manifest from scholarcal.com, downloads this platform's build,
  verifies its sha512, asks the companion to finish any recording and quit, quits the app,
  replaces `/Applications/ScholarCal.app` (macOS) or runs the installer silently (Windows), and
  relaunches. `--dry-run` stops after the verified download. Nothing is force-killed.
- `dev-install <repo>`: builds `electron/` (with the bundled companion) from a checkout with
  `electron-builder --dir` and installs it.
- `restart`: restarts the app; the companion comes back once the app has signed you in.

UI and web changes never need an update: the app loads scholarcal.com.

Requires Node 18.17+. No dependencies.

## Publishing (maintainers)

The package is not on npm yet; the name `scholarcal-desktop` was free on 2026-11-19.

1. Create or use an npm account that will own the package and enable 2FA.
2. `cd packages/scholarcal-desktop-cli && npm publish --access public` (or add an `NPM_TOKEN`
   automation token as a repository secret and publish from CI).
3. Bump `version` here and `VERSION` in `lib/cli.mjs` together for each release.
