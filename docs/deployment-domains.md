# Production Domain Setup

Canonical production domain:

- `https://scholarcal.com`

Redirect-only domain:

- `https://scholarcalendar.com` -> `https://scholarcal.com`

## App behavior in code

- Root metadata uses `https://scholarcal.com` as `metadataBase`.
- Middleware issues a `308` redirect from `scholarcalendar.com` and `www.scholarcalendar.com` to `scholarcal.com`.

## Hosting setup

If deploying on Vercel:

1. Add both domains to the project:
   - `scholarcal.com`
   - `www.scholarcal.com`
   - `scholarcalendar.com`
   - `www.scholarcalendar.com`
2. Set `scholarcal.com` as the primary production domain.
3. Point Namecheap DNS to the host provider.
4. Ensure HTTPS certificates are issued for both domains.

## Required environment values

Set these in production:

```env
NEXT_PUBLIC_APP_URL=https://scholarcal.com
NEXTAUTH_URL=https://scholarcal.com
GOOGLE_REDIRECT_URI=https://scholarcal.com/api/integrations/google/callback
MICROSOFT_REDIRECT_URI=https://scholarcal.com/api/integrations/microsoft/callback
SMARTCAL_BASE_URL=https://scholarcal.com
VAPID_SUBJECT=mailto:noreply@scholarcal.com
```

If voice reply is enabled:

```env
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=...
```

## OAuth provider updates

Update provider dashboards to use the production callbacks:

- Google Calendar OAuth:
  - `https://scholarcal.com/api/integrations/google/callback`
- Microsoft OAuth:
  - `https://scholarcal.com/api/integrations/microsoft/callback`
- Canvas OAuth:
  - `https://scholarcal.com/api/integrations/canvas/oauth/callback`
- Supabase Auth:
  - site URL: `https://scholarcal.com`
  - redirect URL: `https://scholarcal.com/auth/callback`

## Notifications

Apply Supabase migrations before production deploy so in-app notification reads work:

- `supabase/migrations/20260303045000_notifications_reminders_foundation.sql`
- `supabase/migrations/20260315143000_in_app_notification_read_state.sql`

## Verification checklist

1. `https://scholarcal.com` loads successfully.
2. `https://scholarcalendar.com` redirects to `https://scholarcal.com`.
3. Google sign-in returns to `https://scholarcal.com/auth/callback`.
4. Voice note / voice chat still prompt for microphone and work on production origin.
5. In-app notifications appear in the bell and can be marked read.
6. Sound alerts play after the first user interaction on the page.
