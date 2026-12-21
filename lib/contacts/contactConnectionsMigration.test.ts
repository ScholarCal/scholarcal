import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715163000_create_contact_connections.sql'),
  'utf8',
)

describe('bilateral contact connection migration', () => {
  it('keeps address-book contacts private while exposing requests only to participants', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.contact_connection_requests')
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.contact_connections')
    expect(migration).toContain('auth.uid() = requester_user_id OR auth.uid() = recipient_user_id')
    expect(migration).toContain('auth.uid() = user_a_id OR auth.uid() = user_b_id')
    expect(migration).toContain('There are intentionally no client INSERT/UPDATE/DELETE policies')
  })

  it('resolves registered emails inside a generic-result definer function instead of a public auth lookup', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.sync_contact_connection_request()')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.queue_contact_connection_request(p_contact_id uuid)')
    expect(migration).toContain('FROM auth.users AS u')
    expect(migration).toContain('AFTER UPDATE OF email OR DELETE ON public.contacts')
    expect(migration).toContain('contact_connection_requests_one_pending_pair')
    expect(migration).toContain('ON CONFLICT DO NOTHING')
    expect(migration).toContain('The API never exposes this private membership lookup result')
  })

  it('does not send connection requests from background contact auto-population', () => {
    const trigger = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.sync_contact_connection_request()'),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.queue_contact_connection_request('),
    )
    expect(trigger).not.toContain('FROM auth.users')
    expect(trigger).not.toContain('INSERT INTO public.contact_connection_requests')
    expect(migration).not.toContain('AFTER INSERT OR UPDATE OF email')
  })

  it('accepts the connection and both ordered agent trust rows in one database function', () => {
    const acceptance = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.accept_contact_connection_request('),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.decline_contact_connection_request('),
    )
    expect(acceptance).toContain("identity.kind = 'platform'")
    expect(acceptance).toContain('INSERT INTO public.contact_connections')
    expect(acceptance).toContain('INSERT INTO public.claw_agent_pairs')
    expect(acceptance).toContain('v_request.recipient_user_id')
    expect(acceptance).toContain('v_request.requester_user_id')
    expect(acceptance).toContain("SET status = 'accepted'")
  })

  it('revokes only agent trust associated with the contact connection', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS contact_connection_id uuid')
    expect(migration).toContain('WHERE contact_connection_id = p_connection_id')
    expect(migration).toContain("SET status = 'revoked'")
  })

  it('exposes mutations only as authenticated, participant-checked functions', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.accept_contact_connection_request')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.accept_contact_connection_request')
    expect(migration).toContain('recipient_user_id = auth.uid()')
    expect(migration).toContain('requester_user_id = auth.uid()')
    expect(migration).toContain('(user_a_id = v_actor_id OR user_b_id = v_actor_id)')
  })
})
