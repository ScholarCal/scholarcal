# Prompt: tokenized invitation responses

Hand the block below to a fresh agent.

---

Build a way for an invitation recipient to answer **yes / no / needs to reschedule** from outside the
app — from an SMS or email link — without logging in.

## Why

Today a recipient can only respond by being logged into ScholarCal. `app/api/calendar-invitations/[id]/accept/route.ts`
begins with `supabase.auth.getUser()` and 401s without a session. That means an invitation sent by SMS
or email is a dead end: the sender never learns the answer.

## What already exists — do not rebuild it

- `public.calendar_event_invitations` (migration `supabase/migrations/20260715165000_calendar_invitations.sql`)
  already has every state you need:
  `status IN ('pending','accepted','negotiation_pending','declined','cancelled')`.
  **"Needs to reschedule" is `negotiation_pending`**, and it already enqueues into
  `public.calendar_invitation_negotiation_jobs`. Do not invent a new status or a new table for it.
- Four `SECURITY DEFINER` RPCs already implement the transitions:
  `create_calendar_event_invitation`, `accept_calendar_event_invitation`,
  `decline_calendar_event_invitation`, `cancel_calendar_event_invitation`.
- Authenticated routes already exist under `app/api/calendar-invitations/[id]/{accept,decline,cancel}`.
  Leave them working exactly as they are.
- Shared types/helpers: `lib/invitations/calendarInvitations.ts`
  (`CALENDAR_INVITATION_STATUSES`, `toCalendarInvitationView`, `calendarInvitationErrorStatus`).

## The constraint that will bite you

The existing RPCs take the actor from the session, not from an argument:

```sql
-- accept_calendar_event_invitation, line ~375
v_actor_id uuid := auth.uid();
-- decline_calendar_event_invitation, line ~602
AND recipient_user_id = auth.uid()
```

A public token route runs with the **service-role** client, where `auth.uid()` is `NULL`, so calling these
RPCs directly will silently fail to match any row. Do **not** work around this by loosening the existing
functions or by minting a session for the recipient.

Instead add a new token-aware SQL function that derives the actor from the token row and then performs the
same transition — keeping authorization in the database, which is where this codebase already puts it.
Something in the shape of:

```sql
respond_to_calendar_event_invitation_by_token(p_token text, p_response text)
-- p_response IN ('accept','decline','reschedule')
```

Have it resolve the token → invitation → `recipient_user_id`, verify not expired/cancelled, then reuse the
existing transition logic. Prefer refactoring the shared body into an internal helper both the `auth.uid()`
and token-based functions call, over copy-pasting the transition logic.

## Build

1. **Migration** (new file, `supabase/migrations/<timestamp>_invitation_response_tokens.sql`) — additive and
   idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`):
   - `response_token text UNIQUE` on `calendar_event_invitations` — generate with a CSPRNG, URL-safe,
     ≥128 bits of entropy. Store a hash if you prefer; if so, index the hash and document the tradeoff.
   - `response_token_expires_at timestamptz` — default to the event start.
   - `responded_at timestamptz`, `responded_via text CHECK (responded_via IN ('app','link','sms'))` so the
     sender can see *how* it was answered.
   - The token-aware function above.
2. **Public API**: `POST /api/invitations/respond` taking `{ token, response }`. No session required.
   Rate-limit per token and per IP. Return the resulting status.
3. **Public page**: `GET /i/[token]` — shows who invited whom, the title, and the time in the recipient's
   local zone, with three actions. Must render for a logged-out visitor. If the visitor happens to be the
   logged-in recipient, still fine — the token is the authority.
4. **Wire the link** into the invitation notification body in `lib/notifications/contactNotifications.ts`.

## Token semantics (already decided)

- Valid until event start; **reusable** until then, so a mis-tap can be corrected. Record the latest
  response, keep prior ones in an audit trail if cheap.
- One token per invitation. Cancelling the invitation invalidates it.
- The token is a bearer credential: never log it, never put it in a query string you also log, and keep it
  out of error messages.

## Explicitly out of scope

- **Do not use `YES` as an SMS keyword.** Twilio Advanced Opt-Out on Messaging Service
  `MGcb3ceb49ae45bc0e4c16b29d08b1f66c` already owns `YES`/`START`/`UNSTOP` as opt-in keywords; a `YES` reply
  is intercepted by Twilio and auto-answered with "You have successfully been re-subscribed", and would be
  recorded as a consent change rather than an RSVP.
- SMS keyword replies generally are a **follow-up**, not this task. If you add them later use
  `ACCEPT`/`DECLINE`/`RESCHEDULE` or `1`/`2`/`3`, in `app/api/webhooks/twilio/sms/route.ts`, only when the
  sender has exactly one pending invitation — and fall back to the link otherwise.
- Do not change the existing authenticated accept/decline/cancel routes' behaviour.

## Repo conventions (`CLAUDE.md`)

- Dev server is port 3001. Tests: `npx vitest run <path>`.
- Add focused regression tests next to the code, following the `TC-XXX-NN:` naming used in
  `lib/notifications/smsConsent.test.ts` and `app/api/webhooks/twilio/sms/route.test.ts`.
- Migrations must be additive and idempotent.
- **Never run `supabase db push`.** This project's migration ledger is badly out of sync — only 1 of 124
  local migrations is registered remotely, so a push would try to replay ~123 already-applied migrations.
  Apply new SQL directly and verify the objects exist by probing (`pg` over `POOLER_CONNECTION_STRING` in
  `.env.local`; note `DATABASE_URL`'s direct host does not resolve from here).

## Verification

- Unit tests for token generation, expiry, reuse, and each of the three responses.
- A route test proving: no session required; an expired token is rejected; a cancelled invitation's token is
  rejected; an unknown token returns the same generic failure as an expired one (no enumeration oracle).
- Prove the reschedule path actually enqueues a row in `calendar_invitation_negotiation_jobs`.
- Confirm the existing authenticated routes still pass their current tests
  (`app/api/calendar-invitations/`).
