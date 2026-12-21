import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715165000_calendar_invitations.sql'),
  'utf8',
)

describe('registered-user calendar invitation migration', () => {
  it('defines invitations, durable participant links, and a negotiation queue', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.calendar_event_invitations')
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.calendar_event_participants')
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.calendar_invitation_negotiation_jobs')
    expect(migration).toContain('recipient_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL')
    expect(migration).toContain("CHECK (state <> 'acknowledged' OR recipient_event_id IS NOT NULL)")
  })

  it('allows only participants to read and exposes no direct client mutation policy', () => {
    expect(migration.match(/auth\.uid\(\) = sender_user_id OR auth\.uid\(\) = recipient_user_id/g)?.length).toBe(3)
    expect(migration).toContain('No direct client mutation policies are intentional')
    expect(migration).not.toContain('FOR INSERT WITH CHECK')
    expect(migration).not.toContain('FOR UPDATE USING')
    expect(migration).not.toContain('FOR DELETE USING')
  })

  it('requires the active bilateral contact and agent pair when sending', () => {
    const createFunction = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.create_calendar_event_invitation('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.accept_calendar_event_invitation('),
    )
    expect(createFunction).toContain("connection.status = 'active'")
    expect(createFunction).toContain('pair.contact_connection_id = v_connection.id')
    expect(createFunction).toContain("pair.status = 'active'")
    expect(createFunction).toContain('v_sender_peer_did <> v_recipient_agent_did')
    expect(createFunction).toContain('v_recipient_peer_did <> v_sender_agent_did')
    expect(createFunction).toContain('sender_user_id = v_actor_id')
    expect(createFunction).toContain('idempotency_key = p_idempotency_key')
  })

  it('creates an acknowledged recipient event and durable link only for a free fixed slot', () => {
    const acceptFunction = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.accept_calendar_event_invitation('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation('),
    )
    expect(acceptFunction).toContain("event.status IN ('proposed', 'tentative', 'confirmed', 'scheduled', 'locked')")
    expect(acceptFunction).toContain('event.start_time < v_invitation.proposed_end_time')
    expect(acceptFunction).toContain('INSERT INTO public.user_events')
    expect(acceptFunction).toContain("'confirmed'")
    expect(acceptFunction).toContain("'acknowledged'")
    expect(acceptFunction).toContain('INSERT INTO public.calendar_event_participants')
    expect(acceptFunction).toContain('v_recipient_event_id')
    expect(acceptFunction).toContain("v_invitation.status IN ('accepted', 'negotiation_pending')")
    expect(acceptFunction).toContain('A client retry after a lost response links back')
  })

  it('queues flexible requests and fixed conflicts without fabricating a completed negotiation', () => {
    const acceptFunction = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.accept_calendar_event_invitation('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation('),
    )
    expect(acceptFunction).toContain("v_invitation.invitation_kind = 'flexible' OR v_has_conflict")
    expect(acceptFunction).toContain("'flexible_request'")
    expect(acceptFunction).toContain("'fixed_conflict'")
    expect(acceptFunction).toContain('INSERT INTO public.calendar_invitation_negotiation_jobs')
    expect(acceptFunction).toContain("'pending'")
    expect(acceptFunction).not.toContain("SET status = 'completed'")
    expect(acceptFunction).not.toContain('completed_at = now()')
    expect(migration).toContain("CHECK (status <> 'completed' OR negotiation_id IS NOT NULL)")
  })

  it('propagates sender cancellation/deletion and revoked-contact safety states', () => {
    const declineFunction = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.decline_calendar_event_invitation('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.cancel_calendar_event_invitation('),
    )
    const cancelFunction = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.cancel_calendar_event_invitation('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.cancel_calendar_invitations_for_deleted_event('),
    )
    expect(declineFunction).toContain('recipient_user_id = auth.uid()')
    expect(cancelFunction).toContain('invitation.sender_user_id = v_actor_id')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.cancel_calendar_event_invitation')
    expect(migration).toContain("SET status = 'canceled', version = COALESCE(event.version, 1) + 1")
    expect(migration).toContain('BEFORE UPDATE OF status OR DELETE ON public.user_events')
    expect(migration).toContain('AFTER UPDATE OF status ON public.contact_connections')
    expect(migration).toContain("AND status IN ('pending', 'negotiation_pending')")
  })

  it('grants only narrow authenticated transition functions', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.create_calendar_event_invitation')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.create_calendar_event_invitation')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.accept_calendar_event_invitation')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.decline_calendar_event_invitation')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.cancel_calendar_event_invitation')
  })
})
