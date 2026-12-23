# Runbook: University / .edu Sign-In

Nothing in the ScholarCal codebase restricts sign-in by email domain — a
student who cannot sign in with an `.edu` Google account (e.g. `fau.edu`) is
blocked by **external configuration**, not code. Work through this checklist.

## 1. Google OAuth consent screen (most common cause)

In [Google Cloud Console](https://console.cloud.google.com) → APIs & Services
→ OAuth consent screen, for the project owning `GOOGLE_CLIENT_ID`:

- **Publishing status must be "In production", not "Testing".** In Testing
  mode only explicitly listed test users can sign in — everyone else
  (including all `.edu` accounts) gets `access_denied`.
- **User type must be "External".** "Internal" restricts sign-in to your own
  Google Workspace organization, which excludes every university account.
- If the app requests sensitive scopes (Calendar, Gmail), complete **brand
  verification** — unverified apps show a warning wall that university
  accounts often cannot bypass.

## 2. University Workspace admin policy

Many universities run Google Workspace for Education and **block unverified
third-party OAuth apps by default** ("Google hasn't verified this app" →
access blocked by admin).

- Fix on our side: finish Google app verification (above).
- Fix on their side: the university IT admin allowlists the OAuth client ID
  (the value of `GOOGLE_CLIENT_ID`) under Admin Console → Security → API
  Controls → App Access Control. Provide students with the client ID and app
  name when they file the request.
- Workaround that always works today: the student subscribes ScholarCal to
  their Canvas calendar via the ICS feed URL (Canvas → Calendar → Calendar
  Feed) — no OAuth involved.

## 3. Supabase Auth configuration

In Supabase Dashboard → Authentication → Providers:

- **Google**: enabled, with the same client ID/secret as the Cloud Console
  project. Ensure "Authorized redirect URI" in Google Cloud includes the
  Supabase callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`).
- Authentication → URL Configuration: `https://scholarcal.com/**` (and
  `http://localhost:3001/**` for dev) must be in the redirect allowlist, or
  the OAuth round-trip dies at the callback.

## 4. Microsoft sign-in (new)

The sign-in page now offers "Sign in with Microsoft" (Supabase `azure`
provider). It fails silently until configured:

1. [Azure Portal](https://portal.azure.com) → App registrations → New
   registration.
   - Supported account types: **"Accounts in any organizational directory and
     personal Microsoft accounts"** (the `common` tenant) — this is what lets
     both `outlook.com` and university Microsoft 365 accounts in.
   - Redirect URI (Web): `https://<project-ref>.supabase.co/auth/v1/callback`.
2. Create a client secret under Certificates & secrets.
3. Supabase Dashboard → Authentication → Providers → Azure: enable, paste
   Application (client) ID + secret, set Azure Tenant URL to
   `https://login.microsoftonline.com/common`.
4. Universities on Microsoft 365 can also block third-party apps (Entra ID →
   Enterprise applications → Consent settings); the allowlisting request works
   the same way as Google's.

Note: this Azure app is for **sign-in** and only needs `email` scope. The
separate `MICROSOFT_CLIENT_ID` env var used for calendar/mail sync
(Graph API) can be the same app registration with additional scopes, or a
separate one.

## 5. Apple sign-in

The web and Capacitor sign-in screens use Supabase's Apple OAuth provider.
Production requires:

1. Apple Developer Program membership ($99/yr).
2. Create an App ID + **Services ID** with "Sign in with Apple", set the
   Supabase callback URL as the return URL.
3. Create a Sign in with Apple key and use its `.p8` private key, Key ID,
   Team ID, and Services ID to generate Apple's client-secret JWT. Save the
   Services ID as the client ID and the generated JWT as the secret in the
   Supabase Apple provider. Do not paste the raw `.p8` key into Supabase.
4. Add `https://scholarcal.com/auth/callback` and
   `scholarcal://auth/callback` to the Supabase Auth redirect allowlist.

Apple's OAuth response does not provide a full name. ScholarCal preserves any
provider-supplied name and otherwise stores a safe fallback. Private-relay
email local parts are never displayed as names.

## 6. GitHub sign-in

### Owner checklist — verify, change only if different

1. **Identify the active ScholarCal client.** Supabase sent public client ID
   `Iv23lizd6YhERoG45df5` on 2026-12-15. In the owning account or organization,
   open [GitHub Apps](https://github.com/settings/apps) → **Scholarcal** → **Edit**.
   Match the client ID before changing anything. Leave RamWarden credentials alone.
   - **General → Homepage URL** = `https://scholarcal.com`.
   - **Identifying and authorizing users → Callback URL** must include
     `https://eyeiwbznnhsdefhqjqow.supabase.co/auth/v1/callback`.
   - **Permissions & events → Account permissions → Email addresses** = **Read-only**.
     Save changes and approve any permission update GitHub presents. GitHub App
     [permissions](https://docs.github.com/en/rest/users/emails#list-email-addresses-for-the-authenticated-user)
     control email access even when Supabase sends `user:email`. No repository access is needed.
   - If the intended client is a [GitHub OAuth App](https://github.com/settings/developers)
     instead, select it by client ID. Set **Homepage URL** to `https://scholarcal.com`
     and **Authorization callback URL** to `https://eyeiwbznnhsdefhqjqow.supabase.co/auth/v1/callback`.
     Supabase already requests `user:email` for OAuth Apps. Keep the working registration
     if it matches. There is no need to create another app or enable device flow.
2. In [Supabase → Authentication → Sign In / Providers](https://supabase.com/dashboard/project/eyeiwbznnhsdefhqjqow/auth/providers)
   → **GitHub**, keep **Enable Sign in with GitHub** on. **Client ID** must match the
   selected registration and **Client Secret** must belong to that same client.
   Leave a working masked secret in place. If a replacement is required, enter it
   directly in Supabase and save. Keep it out of source control and PRs.
3. In [Authentication → URL Configuration](https://supabase.com/dashboard/project/eyeiwbznnhsdefhqjqow/auth/url-configuration),
   set **Site URL** to `https://scholarcal.com`. Under **Redirect URLs**, verify coverage
   for the following callbacks. Keep existing entries for other flows. Add only
   missing coverage. The [patterns](https://supabase.com/docs/guides/auth/redirect-urls)
   include the dynamic query string.
   - `https://scholarcal.com/auth/callback?returnTo=**`
   - `https://www.scholarcal.com/auth/callback?returnTo=**`
   - `scholarcal://auth/callback?provider=github` for the native app
4. After release, open [apex sign-in](https://scholarcal.com/auth/signin?returnTo=%2Fdashboard)
   and [www sign-in](https://www.scholarcal.com/auth/signin?returnTo=%2Fdashboard)
   in separate fresh browser sessions. Choose GitHub with a verified private email,
   confirm consent requests no repository access, and check that each dashboard
   opens on its starting host and stays signed in after reload. In
   [Authentication → Users](https://supabase.com/dashboard/project/eyeiwbznnhsdefhqjqow/auth/users),
   confirm the expected account has a GitHub identity. Repeat sign-in on iPhone.

Supabase automatically links OAuth identities that return the same verified
email. An Apple private-relay address is intentionally a different email and
therefore is not silently merged with an existing account.

## 7. Connecting several logins to one account (SEC-016)

When the emails differ, people connect a login themselves in **Settings → Account → Sign-in methods**.

1. In Supabase → Authentication → Sign In / Providers, turn on **Allow manual linking**.
   Until then Connect answers "not turned on yet". Nothing else changes for existing sign-ins.
2. Check it: sign in the usual way, connect a GitHub login that uses another email, sign out,
   sign in with GitHub on web and on iPhone. Both must show the same events.

A login that already made its own ScholarCal account cannot be connected to another one.
On the first day the intro offers to delete that new account; later it needs support.

## Quick triage

| Symptom | Likely cause |
|---|---|
| `access_denied` immediately at Google | Consent screen in Testing mode |
| "App blocked — contact your admin" | University Workspace policy; needs allowlisting or our verification |
| Google works for gmail.com but not fau.edu | Same as above (admin policy) |
| Redirects back to sign-in with `callback_error` | Supabase redirect allowlist / callback URL mismatch |
| Microsoft button errors instantly | Azure provider not configured in Supabase |
| GitHub button errors instantly | GitHub OAuth App or Supabase provider is not configured |
