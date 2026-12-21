import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: vi.fn(),
  requireScope: (scopes: string[], scope: string) => scopes.includes(scope),
}))
vi.mock('@/lib/automations/api', () => ({
  getUserProductTier: vi.fn(async () => 'pro'),
  getUserTier: vi.fn(async () => 'power_user'),
  insertAudit: vi.fn(),
}))

import { DELETE, POST } from './route'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { getUserProductTier } from '@/lib/automations/api'

const USER_ID = '33333333-3333-4333-8333-333333333333'
const AUTOMATION_ID = '44444444-4444-4444-8444-444444444444'

function createDbMock(options?: {
  existingAutomation?: Record<string, unknown> | null
}) {
  const inserts: Array<Record<string, unknown>> = []
  const updates: Array<Record<string, unknown>> = []

  const from = vi.fn((table: string) => {
    if (table === 'automations') {
      const chain: any = {
        insert: vi.fn((row: Record<string, unknown>) => {
          inserts.push(row)
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: { id: AUTOMATION_ID, state: 'active', trigger_config: row.trigger_config },
                error: null,
              })),
            })),
          }
        }),
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => ({ data: options?.existingAutomation ?? null, error: null })),
        update: vi.fn((patch: Record<string, unknown>) => {
          updates.push(patch)
          return chain
        }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(resolve),
      }
      return chain
    }
    return { insert: vi.fn(async () => ({ error: null })) }
  })

  return { db: { from } as any, inserts, updates }
}

function scheduleRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/public/v1/messages/schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sc-test' },
    body: JSON.stringify(body),
  })
}

const VALID_BODY = {
  to: ['joseph@example.com'],
  subject: 'Bug fixes shipped',
  body: 'Hi Joseph, the fixes from your test run are deployed.',
  send_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
}

describe('public scheduled messages endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(validateApiKeyFromHeader).mockResolvedValue({ userId: USER_ID, scopes: ['agent:read', 'agent:write'] })
    vi.mocked(getUserProductTier).mockResolvedValue('pro' as never)
  })

  it('TC-SMSG-01: an invalid key is rejected before any write', async () => {
    vi.mocked(validateApiKeyFromHeader).mockResolvedValueOnce(null)
    const { db } = createDbMock()
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await POST(scheduleRequest(VALID_BODY))
    expect(response.status).toBe(401)
  })

  it('TC-SMSG-02: schedules a one-shot email.send automation with run_at and no confirmation gate', async () => {
    const { db, inserts } = createDbMock()
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await POST(scheduleRequest(VALID_BODY))
    const body = await response.json()

    expect(response.status, JSON.stringify(body)).toBe(201)
    expect(body.scheduled_message).toMatchObject({
      automation_id: AUTOMATION_ID,
      to: ['joseph@example.com'],
      state: 'scheduled',
    })
    const automation = inserts[0] as {
      state: string
      trigger_type: string
      trigger_config: { run_at: string; preapproved_via: string }
      workflow_spec: { steps: Array<{ contract: string; confirm: boolean; risk: string; payload: { to: string[] } }> }
    }
    expect(automation.state).toBe('active')
    expect(automation.trigger_type).toBe('schedule')
    expect(automation.trigger_config.run_at).toBe(VALID_BODY.send_at)
    expect(automation.trigger_config.preapproved_via).toBe('public_api')
    const step = automation.workflow_spec.steps[0]
    expect(step.contract).toBe('email.send')
    expect(step.risk).toBe('HIGH')
    expect(step.confirm).toBe(false)
    expect(step.payload.to).toEqual(['joseph@example.com'])
  })

  it('TC-SMSG-03: a past send_at is rejected', async () => {
    const { db, inserts } = createDbMock()
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await POST(scheduleRequest({
      ...VALID_BODY,
      send_at: new Date(Date.now() - 60_000).toISOString(),
    }))

    expect(response.status).toBe(400)
    expect(inserts).toHaveLength(0)
  })

  it('TC-SMSG-04: free plans cannot schedule sends', async () => {
    vi.mocked(getUserProductTier).mockResolvedValueOnce('free' as never)
    const { db, inserts } = createDbMock()
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await POST(scheduleRequest(VALID_BODY))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body.code).toBe('UPGRADE_REQUIRED_EMAIL_SEND')
    expect(inserts).toHaveLength(0)
  })

  it('TC-SMSG-05: cancelling an active scheduled message retires it; a fired one refuses', async () => {
    const active = createDbMock({
      existingAutomation: {
        id: AUTOMATION_ID,
        state: 'active',
        trigger_type: 'schedule',
        trigger_config: { run_at: VALID_BODY.send_at },
      },
    })
    vi.mocked(createAdminClient).mockReturnValue(active.db)

    const cancelled = await DELETE(new Request(
      `http://localhost/api/public/v1/messages/schedule?id=${AUTOMATION_ID}`,
      { method: 'DELETE', headers: { Authorization: 'Bearer sc-test' } },
    ))
    expect(cancelled.status).toBe(200)
    expect(active.updates).toContainEqual({ state: 'canceled' })

    const fired = createDbMock({
      existingAutomation: {
        id: AUTOMATION_ID,
        state: 'completed',
        trigger_type: 'schedule',
        trigger_config: { run_at: VALID_BODY.send_at },
      },
    })
    vi.mocked(createAdminClient).mockReturnValue(fired.db)

    const refused = await DELETE(new Request(
      `http://localhost/api/public/v1/messages/schedule?id=${AUTOMATION_ID}`,
      { method: 'DELETE', headers: { Authorization: 'Bearer sc-test' } },
    ))
    const refusedBody = await refused.json()
    expect(refused.status).toBe(409)
    expect(refusedBody.error).toContain('already fired')
    expect(fired.updates).toHaveLength(0)
  })
})
