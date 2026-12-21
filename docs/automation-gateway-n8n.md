# Automation Gateway + n8n Integration

This implementation adds a secure automation gateway so agent tasks run inside SmartCalendar policy boundaries.

## Added routes

User-facing:
- `POST /api/automations`
- `GET /api/automations`
- `POST /api/automations/presets/import`
- `POST /api/automations/:id/validate`
- `POST /api/automations/:id/activate`
- `POST /api/automations/:id/run`
- `POST /api/automations/:id/runs/:runId/confirm`
- `POST /api/automations/scheduled/run`

Internal signed routes (for n8n):
- `POST /api/agent/runs/:runId/dispatch`
- `POST /api/agent/execute/:contract`

## Security controls

- Every internal execution request requires `X-SmartCalendar-Signature`.
- Signature = `HMAC_SHA256(raw_body, N8N_WEBHOOK_SECRET)`.
- Contract execution is allowlisted in `lib/automations/contractExecutor.ts`.
- High-risk contracts are modeled via step risk + confirmation state.
- Audit entries are written to `audit_events`.

## Environment variables

Set in SmartCalendar app runtime:
- `N8N_BASE_URL` (example: `http://localhost:5678`)
- `N8N_API_KEY` (optional)
- `N8N_WEBHOOK_SECRET` (required)

Set in n8n runtime:
- `SMARTCAL_BASE_URL`
- `N8N_WEBHOOK_SECRET` (must match SmartCalendar)

Set in Supabase Edge Function runtime:
- `NEXT_PUBLIC_APP_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

## Current allowlisted contracts

- `inbox.read` (LOW)
- `inbox.classify` (LOW)
- `inbox.clean` (LOW/MED)
- `inbox.archive` (MED)
- `inbox.delete` (IRREVERSIBLE, confirmation expected; power-user only by policy)
- `email.draft` (LOW)
- `email.reply` (HIGH)
- `email.send` (HIGH)
- `task.schedule_block` (MED)

## Reply / draft behavior

- `email.draft` and `email.reply` use the same `OPENAI_API_KEY` model path as scheduling assistant (`gpt-4o-mini` via chat completions).
- `email.reply` supports `send: false` (draft-only) and `send: true` (sends via existing provider integrations).

## Scheduled runner (end-to-end)

Added:
- Edge function: `supabase/functions/auto-automation-runner/index.ts`
- Cron migration: `supabase/migrations/20260302020000_schedule_auto_automation_runner.sql`

Behavior:
1. pg_cron triggers edge function every 5 minutes.
2. Edge function calls `POST /api/automations/scheduled/run` with service-role auth.
3. API checks due schedules (`trigger_config.cron`, `trigger_config.timezone`), creates idempotent runs, and triggers n8n for runs that do not require confirmation.

Manual dry-run:

```bash
curl -X POST http://localhost:3001/api/automations/scheduled/run \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  --data '{"dry_run":true,"max_automations":100}'
```

## Notes

- n8n is orchestrator only; provider OAuth access remains in SmartCalendar.
- Standard users should use template/NLP flows constrained by policy.
- Power users can be enabled later with stricter governance on custom steps.
