# iOS device and TestFlight builds

**Build only from `main`.** Never build a phone or TestFlight build from a feature
branch, a "build candidate" branch, or a worktree with uncommitted changes.

Why: on 2026-11-20 build 15 was made from `codex/ios-build-candidate`, which carried
iOS fixes from an unmerged PR. The next build, from `main`, lost them (no Liquid
Glass tab bar, a pinned month label, no sideways swipe; the label was then over-corrected away and had to come back) and looked like an old build.
If a fix is not on `main`, it is not shipped.

## Steps (owner's Mac, `~/scholarcal/smartcalendar`)

```bash
git checkout main && git pull --ff-only
npm ci
npm run mobile:sync      # fresh web build + cap sync
npm run mobile:open:ios  # then Product > Run on the iPhone
```

- Do **not** run `npm run mobile:assets`: it regenerates and overwrites the light,
  dark and tinted app icons.
- Xcode's "Build mobile assets" phase also rebuilds `mobile/dist` and runs
  `cap copy ios` on every build, so a stale web bundle cannot be packaged.

## Build numbers

- The project's `CURRENT_PROJECT_VERSION` is the build number. Archive with it as
  committed; do not pass `CURRENT_PROJECT_VERSION=<n>` on the command line (builds
  21–25 did, which left the project at 13 and the extensions at 4).
- All six configurations (App, NextEvent, ReminderNotification × Debug/Release)
  must agree, and the number must be above the last upload. CI checks both
  (`lib/native/iosReleaseBuild.test.ts`, IOS-019); raise `HIGHEST_UPLOADED_BUILD`
  there after each accepted upload.
- Release builds that bundle unmerged PRs for a TestFlight build are still built
  from `main`: merge the PRs first, then archive.

## Guard

`mobile/src/lib/iosLookContract.test.ts` (IOS-014) runs in CI and fails if the
native tab bar, its Liquid Glass, the glass floating buttons, the per-month
sticky labels, sideways swipe or the Xcode rebuild phase regress.
