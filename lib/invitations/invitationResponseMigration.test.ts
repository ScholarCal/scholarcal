import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations_archive/20260804120000_invitation_response_tokens.sql'),
  'utf8',
)

describe('invitation response token migration', () => {
  it('TC-IRM-01: adds the decided columns and a unique token index idempotently', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS response_token text')
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS response_token_expires_at timestamptz')
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS responded_via text')
    expect(migration).toContain('CREATE UNIQUE INDEX IF NOT EXISTS calendar_event_invitations_response_token_idx')
  })

  it('TC-IRM-02: generates URL-safe tokens with at least 192 bits of CSPRNG entropy', () => {
    expect(migration).toContain("gen_random_bytes(24)")
    expect(migration).toContain("translate(")
    expect(migration).toContain("'+/'")
    expect(migration).toContain("'-_'")
    expect(migration).toContain('NEW.proposed_start_time')
  })

  it('TC-IRM-03: makes the auth and token paths share one transition engine', () => {
    expect(migration).toContain('calendar_event_invitation_response_transition(')
    expect(migration).toMatch(/accept_calendar_event_invitation[\s\S]*calendar_event_invitation_response_transition/)
    expect(migration).toMatch(/respond_to_calendar_event_invitation_by_token[\s\S]*calendar_event_invitation_response_transition/)
  })

  it('TC-IRM-04: reschedule reuses the existing participant and negotiation tables', () => {
    expect(migration).toContain("'recipient_reschedule'")
    expect(migration).toContain('INSERT INTO public.calendar_invitation_negotiation_jobs')
    expect(migration).toContain('ON CONFLICT (invitation_id) DO UPDATE SET')
    expect(migration).not.toContain('CREATE TABLE IF NOT EXISTS public.invitation_response_history')
  })

  it('TC-IRM-05: cancellation and expiry share one non-enumerating database error', () => {
    expect(migration).toMatch(/NOT FOUND[\s\S]*status = 'cancelled'[\s\S]*response_token_expires_at <= now\(\)/)
    expect(migration).toContain("RAISE EXCEPTION 'Invitation link unavailable' USING ERRCODE = 'P0002'")
  })

  it('TC-IRM-06: only service role can invoke public token mutation and rate limiting', () => {
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.respond_to_calendar_event_invitation_by_token(text, text) TO service_role')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.consume_invitation_response_budget(text, text) TO service_role')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.get_calendar_event_invitation_by_response_token(text) TO service_role')
    expect(migration).toContain('REVOKE SELECT ON public.calendar_event_invitations FROM anon, authenticated')
  })

  it('TC-IRM-07: enforces the balanced rolling one-minute budgets', () => {
    expect(migration).toContain("occurred_at > now() - interval '1 minute'")
    expect(migration).toContain('v_token_count >= 12')
    expect(migration).toContain('v_ip_count >= 60')
  })
})
