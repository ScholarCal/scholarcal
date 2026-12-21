# SmartCalendar — MVP Build Plan
> Last updated: 2026-02-22

---

## Design Principle
```
LLM = propose    |    Code = validate    |    User = confirm    |    Backend = commit
```
No silent AI mutations. Every AI-proposed event passes user confirmation before hitting the ledger.

---

## Current State (as of 2026-02-22)

### What is working / built
| File | Status | Notes |
|---|---|---|
| `POST /api/assistant/schedule` | Built | OpenAI GPT-6 Luna, propose-only, returns `{ stage, intent, normalized }` |
| `POST /api/assistant/confirm` | Built | Conflict check → insert `user_events` (status='confirmed') → audit log |
| `lib/scheduling/schema.ts` | Built | Zod schema for `ScheduleIntent` |
| `lib/scheduling/validate.ts` | Built | Time parsing + min-duration guard |
| `GET/POST /api/integrations/google/*` | Built | Server-side Google Calendar read |
| `GET /api/integrations/canvas/*` | Built | Canvas events + profile |
| Supabase edge functions | Scaffolded | `send-sms-reminders`, `send-single-sms` (not wired to confirmed events yet) |
| Calendar UI (Month/Week/Day) | Built | Reads from `user_events` via `/api/events` |
| `src/components/chat/AIChat.tsx` | Broken | Points at defunct `/api/ai-agents` Python subprocess |
| `supabase/migrations/` | Partial | `calendar_integrations` table exists; `audit_events` table may be missing |

### Key architectural issues
1. `AIChat` is wired to the old Python/CrewAI subprocess — needs to be rewired to `/api/assistant/schedule`
2. No confirmation UI — `/api/assistant/confirm` exists but nothing calls it from the frontend
3. `audit_events` table is written to in the confirm route but no migration creates it
4. LLM provider is OpenAI — project uses `OPENAI_API_KEY`; switch to Anthropic if preferred
5. Duplicate component trees (`src/components/` vs `app/components/` vs `src/components/calendar/`) — consolidate

---

## Milestones to Reach MVP

### M1 — Fix the Chat → Proposal → Confirmation Loop ✅ DONE (2026-02-22)

**Changes made:**
- Rewrote `src/components/chat/AIChat.tsx`: POSTs to `/api/assistant/schedule`, holds proposal in state, renders confirm card with Confirm/Cancel, calls `/api/assistant/confirm`, handles 409 conflict and 500-with-event (audit failure) distinctly, emits `onEventConfirmed()` callback
- Updated `app/page.tsx`: imported `AIChat`, mounted above `EventsPanel` in right-side panel, wired `onEventConfirmed` to `setRefreshEvents` to force calendar re-render

**Known remaining gap:** `/api/ai-agents` Python subprocess stub still exists but is no longer referenced by any UI. Can be deleted at any time.

**Acceptance:** User types "Schedule a study session tomorrow at 3pm", sees a proposed card, clicks Confirm, event appears on calendar.

---

### M2 — Audit Log Migration ✅ DONE (pre-existing as of 2026-02-22)

Migration `20260222175000_create_audit_events.sql` already exists with correct schema, RLS, and indexes. Aligns with what `/api/assistant/confirm` inserts. No action needed.

---

### M3 — Conversation History ✅ DONE (2026-02-22)

**Changes made:**
- `app/api/assistant/schedule/route.ts`: accepts `history: HistoryMessage[]` (optional, defaults `[]`); builds OpenAI messages as `[system, ...history, {role:'user', message}]`; response shape unchanged
- `src/components/chat/AIChat.tsx`: `Message` type gains `display?: ReactNode` (UI render) separate from `content` (history passing); proposal branch stores `JSON.stringify(normalized)` as `content` and human-readable string as `display`; POST includes `history: messages.map({role,content})` (pre-append snapshot via React closure timing)

---

### M4 — Auto Study Block Planner ✅ DONE (2026-02-22)

**Changes made:**
- `lib/scheduling/schema.ts`: added `studyPlanIntentSchema` + `StudyPlanIntent` (Zod, `action: 'study_plan'`, `subject`, `due_date_iso YYYY-MM-DD`, `estimated_hours`). Existing `scheduleIntentSchema` unchanged.
- `lib/planning/studyPlanner.ts` (NEW): pure deterministic `generateStudyBlocks`. Exports `StudyPreferences`, `DEFAULT_PREFERENCES` (quiet 22–8, max 3h/day, 90 min blocks), `ProposedBlock`. Algorithm: walks forward in 15-min steps from `max(now+1h, due-48h)`, rejects quiet-hour overlaps, event overlaps, daily cap exceeded; final pass assigns "Study block N of T" titles.
- `app/api/assistant/schedule/route.ts`: SYSTEM_PROMPT now dynamic (injects today's date, describes both intent formats); `studyPlanIntentSchema.safeParse` branches before existing single-event path; study_plan path authenticates user, fetches existing events in window, runs planner, returns `{ stage: 'proposed_multi', intent, blocks }`. Single-event path and response shape unchanged.
- `src/components/chat/AIChat.tsx`: `StudyPreferences` + `DEFAULT_PREFERENCES` in component state; `pendingBlocks`/`blockConfirmIndex`/`confirmedCount` state; `StudyPlanSummary` inline component (shown once in history); `PendingBlockCard` (one block at a time: Confirm / Skip / Cancel all); `advanceBlockSeries()` helper; `proposed_multi` branch in `handleSubmit`; empty-blocks case shows "couldn't find enough free time" message. Single-event M1 card and M3 history passing unchanged.

**Known limitation:** block times are UTC-based; confirm route interprets `date T HH:MM` as server-local time. On a UTC server these are identical; timezone mismatch on non-UTC dev machines is a pre-existing design issue in the confirm route.

---

### M5 — Reminder Engine ✅ DONE (2026-02-22)

**Pre-flight findings:**
- `confirm/route.ts`: already authenticated; `insertPayload` omits both new columns → defaults apply. **No changes needed.**
- `send-sms-reminders`: status was `'scheduled'` (wrong), window was fixed 30 min (wrong), dedup used `event_reminders` table (replaced), join path `users!inner(user_settings!inner(...))` was invalid (no public `users` table).
- `user_settings` table with `phone_number`/`sms_enabled` exists (migration `_azure_wood`).
- `event_reminders` table still exists (orphaned, not removed — no data loss).

**Changes made:**
- `supabase/migrations/20260222180000_add_reminder_columns.sql` (NEW): adds `reminder_schedule JSONB DEFAULT '[{"offset_minutes":1440}]'` and `reminded_at JSONB DEFAULT '{}'` to `user_events`; partial index on `(status, start_time) WHERE status = 'confirmed'`.
- `supabase/functions/send-sms-reminders/index.ts` (PATCHED): status filter → `'confirmed'`; 7-day window; two-query user settings batch (user_events → user_settings via userIds); per-event offset iteration from `reminder_schedule`; `reminded_at[offsetKey]` dedup guard; updates `reminded_at` JSONB after successful send; returns `{processed, sent, skipped}`.
- `app/api/assistant/confirm/route.ts`: **no changes** (auth present, insert omits columns, defaults apply).
- `supabase/migrations/20260222181000_schedule_reminder_cron.sql` (NEW): `pg_cron` + `pg_net` extensions; `cron.schedule('send-sms-reminders', '*/15 * * * *', ...)` via `net.http_post`; uses `app.supabase_functions_url` and `app.service_role_key` GUC settings (operator must set before applying).

**Known limitation:** `reminded_at` update is non-atomic — two overlapping cron runs (very unlikely at 15-min interval) could double-send before either updates the column. Post-MVP: add `FOR UPDATE` row lock or advisory lock.

---

### M6 — Email Drafting (Safe Mode) ✅ DONE (2026-02-22)

**Changes made:**
- `lib/scheduling/schema.ts`: added `draftEmailIntentSchema` + `DraftEmailIntent` (`action:'draft_email'`, `to` nullable, `subject`, `body`). Existing schemas unchanged.
- `app/api/assistant/schedule/route.ts`: extended system prompt with email draft JSON format (third format option); imported `draftEmailIntentSchema`; added `maybeDraftEmail.safeParse(parsed)` branch after study_plan branch — returns `{ stage:'email_draft', draft }` (no auth required, no DB access).
- `src/components/chat/AIChat.tsx`: added `Mail`+`Copy` lucide imports; imported `DraftEmailIntent`; added `EmailDraftCard` module-level component (internal `copied` state, `navigator.clipboard.writeText`, 2s flash); added `email_draft` branch in `handleSubmit` — appends draft as `display` ReactNode (does NOT block `isBusy`, no `pendingEmailDraft` state needed).

**Design decisions:**
- Single LLM pass: system prompt instructs LLM to generate a complete ready-to-send email body (greeting + body + `[Your name]` placeholder sign-off). No second LLM call.
- `to` is nullable — user may not know the exact address; they fill it in after copying.
- Draft card appears in message history stream, not as a separate pending state — consistent with "no blocking" (chat stays active after seeing a draft).
- Copy button assembles `To: ...` + `Subject: ...` + body as plain text for clipboard.

---

### M7 — Canvas Token Security (Security Debt) ✅ DONE (2026-02-22)

**Pre-flight findings:**
- `calendar_integrations` had no `user_id` column — identity was `user_email`. Added `user_id UUID REFERENCES auth.users(id)` with unique constraint on `(user_id, provider)`.
- Both Canvas routes (`events/`, `profile/`) read `apiKey` and `baseUrl` from query string. Fully replaced.
- `_quarantine/` env files: no Canvas credentials found.
- `.env.example`: contained live `CANVAS_API_KEY` and `CANVAS_BASE_URL` values (and other live credentials — **those require manual rotation, outside M7 scope**).
- No `.gitignore` existed — created.

**Changes made:**
- `supabase/migrations/20260222182000_canvas_token_storage.sql` (NEW): adds `user_id`, `canvas_domain`, `canvas_access_token`, `canvas_token_added_at` columns; unique index on `(user_id, provider) WHERE user_id IS NOT NULL`; new RLS policy `auth.uid() = user_id` (existing email policy preserved for backward compat)
- `app/api/integrations/canvas/token/route.ts` (NEW): POST, authenticated, validates + normalizes `canvas_domain` (strips protocol/trailing slash), validates token min-length 20, upserts into `calendar_integrations` on `(user_id, provider)`, never echoes token
- `app/api/integrations/canvas/events/route.ts` (REPLACED): auth → fetch credentials from DB → `CanvasService(token, https://domain)` → identical response shape
- `app/api/integrations/canvas/profile/route.ts` (REPLACED): same pattern
- `src/types/supabase.ts`: added `calendar_integrations` Row/Insert/Update types including new columns
- `.env.example`: removed `CANVAS_API_KEY` and `CANVAS_BASE_URL` entries; replaced with registration instructions
- `.gitignore` (NEW): standard Next.js entries + `.env.local` + `_quarantine/`

**⚠️ Manual action required (outside M7 scope):**
- Rotate `CANVAS_API_KEY` visible in `.env.example` (now removed from file but was already committed)
- Scrub other live secrets from `.env.example`: Supabase keys, OpenAI key, Google OAuth, Prisma keys, Onecal key, NextAuth secret

---

## What NOT to Build in Phase 1
- Agent-to-agent negotiation
- Mobile app
- Auto-sending emails
- Multi-user meeting scheduling
- Stripe/billing (table exists, skip for now)

---

## Open Questions
- [ ] Stick with OpenAI or switch to Anthropic Claude? (route is easy to swap)
- [ ] Do we want conversation persistence across browser sessions? (requires DB table for chat history)
- [ ] What reminder delivery channel: SMS (wired), email, or push?
- [ ] Resolve auth: NextAuth bridge vs pure Supabase Auth (currently both are present)

---

## Build Order
```
M1 (fix chat loop)  ←  highest impact, unblocks everything visible
M2 (audit log)      ←  needed for M1 to not error in prod
M3 (conversation)   ←  quality of life, do early
M4 (study planner)  ←  sticky differentiator
M5 (reminders)      ←  trust feature
M6 (email draft)    ←  nice-to-have
M7 (Canvas security) ← security debt, do before any public launch
```

---

## Security Requirements (Unchanged)
- No frontend bearer token handling for Google/Canvas
- No direct client DB writes for AI-generated events
- Encrypt provider tokens at rest where possible
- Rotate old leaked keys from quarantined env files (`_quarantine/`)
