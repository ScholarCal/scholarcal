# ScholarCal mobile client

This is a bundled Capacitor client. It does not use `server.url`; the native
apps ship the Vite build and call `https://scholarcal.com` with the signed-in
user's Supabase bearer token.

## Local workflow

Use Node 22 or newer. Add the public Supabase values shown in `.env.example`
to the repository root `.env.local`.

Apple builds require macOS 15.6 or newer and Xcode 26 or newer. Capacitor 8's
Swift Package Manager frameworks are built with Swift 6.2; opening this project
with Xcode 16 causes misleading compile errors in `SharePlugin`,
`StatusBarPlugin`, and other Capacitor plugins. Check the selected toolchain
before syncing or opening the project:

```sh
npm run mobile:doctor:ios
npm run mobile:typecheck
npm run mobile:build
npm run mobile:sync
npm run mobile:open:ios
npm run mobile:open:android
```

If the preflight reports an old toolchain, update macOS and install Xcode 26 or
newer. After installing it, select it and refresh the native dependencies:

```sh
sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer
npm ci
npm run mobile:sync
npm run mobile:open:ios
```

If Xcode still shows diagnostics cached by the old compiler, use
**File → Packages → Reset Package Caches** and clean the build folder once.

As of April 28, 2026, App Store Connect also requires iOS submissions to use
Xcode 26 or newer with the iOS 26 SDK or newer, so downgrading or patching an
individual Capacitor plugin is not a submission-safe workaround.

The iOS target is configured for Apple Team `KC39RL5C7W`, the
`scholarcal://` callback scheme, Sign in with Apple, Associated Domains, and
APNs. The Android target is configured for the same callback scheme, verified
links, and FCM. Apple and GitHub authentication use Supabase OAuth in the
system browser and return to `scholarcal://auth/callback`.

The Xcode target produces an iPhone/iPad app, not a Mac Catalyst or native
macOS binary. It can still be offered unmodified on Apple-silicon Macs through
the "iPhone and iPad Apps on Apple Silicon Mac" setting in App Store Connect;
test the `My Mac (Designed for iPad/iPhone)` destination before enabling that
availability. The Electron DMG/ZIP release is a separate desktop distribution.

## Release configuration still required

- Add `ios/App/App/GoogleService-Info.plist` only if Firebase is used on iOS;
  direct APNs does not require it. APNs server credentials stay in the hosted
  backend environment.
- Download the Android Firebase `google-services.json` for
  `com.scholarcal.app` into `android/app/`. It is intentionally ignored.
- Set the production Play signing fingerprint in the hosted
  `/.well-known/assetlinks.json` configuration.
- Keep the Supabase redirect allowlist updated with
  `scholarcal://auth/callback`; integration callbacks use
  `scholarcal://oauth/<provider>`.
- Build the final iOS archive with Xcode 26 or newer and an installed private-key
  signing identity. Do not commit signing keys, provisioning profiles, APNs
  keys, Firebase service-account credentials, or Android keystores.
