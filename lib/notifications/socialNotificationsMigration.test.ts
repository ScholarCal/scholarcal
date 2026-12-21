import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { notificationEntityTypeSchema } from './schema'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260723090000_mobile_social_notifications.sql'),
  'utf8',
)

describe('mobile social notification schema', () => {
  it('keeps legacy queue entities and adds each mobile social entity', () => {
    for (const entityType of [
      'event',
      'task',
      'booking',
      'contact_request',
      'contact_connection',
      'calendar_invitation',
      'agent_message',
    ]) {
      expect(notificationEntityTypeSchema.parse(entityType)).toBe(entityType)
      expect(migration).toContain(`'${entityType}'`)
    }
  })

  it('adds an owner-scoped acknowledgement field for durable inbound A2A feed items', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS viewed_at timestamptz')
    expect(migration).toContain('CREATE POLICY a2a_inbound_requests_ack_own')
    expect(migration).toContain('GRANT UPDATE (viewed_at)')
  })
})
