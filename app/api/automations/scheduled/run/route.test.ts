import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/automations/n8n', () => ({
  n8nConfigured: vi.fn(() => false),
  triggerN8nAutomationRun: vi.fn(),
}))

import { GET, POST } from './route'
import { createAdminClient } from '@/lib/supabase/admin'

const AUTOMATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CRON_SECRET = 'test-cron-secret'
const SERVICE_ROLE_KEY = 'test-service-role'

const SEND_STEP = {
  contract: 'email.send',
  risk: 'HIGH',
  confirm: false,
  depends_on: [],
  preconditions: ['mail.provider_connected'],
  postconditions: ['mail.sent'],
  write_set: ['sent_emails'],
  ttl_seconds: 3600,
  payload: { provider: 'google', to: ['joseph@example.com'], subject: 'Fixes shipped', body: 'Hi Joseph' },
}

function oneShotAutomation(runAt: string) {
  return {
    id: AUTOMATION_ID,
    user_id: USER_ID,
    state: 'active',
    trigger_type: 'schedule',
    trigger_config: { run_at: runAt },
    workflow_spec: { steps: [SEND_STEP] },
  }
}

function createDbMock(options: {
  automations: Array<Record<string, unknown>>
  existingRun?: { id: string; status: string } | null
}) {
  const automationUpdates: Array<Record<string, unknown>> = []
  const runInserts: Array<Record<string, unknown>> = []
  const stepInserts: Array<unknown> = []

  const from = vi.fn((table: string) => {
    if (table === 'automations') {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        update: vi.fn((patch: Record<string, unknown>) => {
          automationUpdates.push(patch)
          return chain
        }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: options.automations, error: null }).then(resolve),
      }
      return chain
    }
    if (table === 'automation_runs') {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => ({ data: options.existingRun ?? null, error: null })),
        update: vi.fn(() => chain),
        insert: vi.fn((row: Record<string, unknown>) => {
          runInserts.push(row)
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: 'run-1', ...row }, error: null })),
            })),
          }
        }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(resolve),
      }
      return chain
    }
    if (table === 'automation_run_steps') {
      return {
        insert: vi.fn(async (rows: unknown) => {
          stepInserts.push(rows)
          return { error: null }
        }),
      }
    }
    if (table === 'audit_events') {
      return { insert: vi.fn(async () => ({ error: null })) }
    }
    return {}
  })

  return { db: { from } as any, automationUpdates, runInserts, stepInserts }
}

describe('scheduled automation runner — one-shot run_at', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = CRON_SECRET
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_ROLE_KEY
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
  })

  afterEach(() => {
    delete process.env.CRON_SECRET
    vi.unstubAllGlobals()
  })

  it('TC-SCHED-01: cron GET without the secret is unauthorized', async () => {
    const response = await GET(new Request('http://localhost/api/automations/scheduled/run'))
    expect(response.status).toBe(401)
  })

  it('TC-SCHED-02: a due one-shot fires once via the once idempotency key and retires the automation', async () => {
    const dueRunAt = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { db, automationUpdates, runInserts } = createDbMock({
      automations: [oneShotAutomation(dueRunAt)],
    })
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await GET(new Request('http://localhost/api/automations/scheduled/run', {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.totals.triggered).toBe(1)
    expect(runInserts[0]).toMatchObject({
      automation_id: AUTOMATION_ID,
      idempotency_key: `scheduled:${AUTOMATION_ID}:once`,
      trigger_source: 'schedule',
    })
    expect((runInserts[0] as { input_payload: { run_at: string } }).input_payload.run_at)
      .toBe(dueRunAt)
    // Retired so it can never re-fire even after the idempotency window
    expect(automationUpdates).toContainEqual({ state: 'completed' })
    // Dispatched locally because n8n is not configured
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/agent/runs/run-1/dispatch'))).toBe(true)
  })

  it('TC-SCHED-03: a future run_at is skipped as not due and stays active', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const { db, automationUpdates, runInserts } = createDbMock({
      automations: [oneShotAutomation(future)],
    })
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await GET(new Request('http://localhost/api/automations/scheduled/run', {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    }))
    const body = await response.json()

    expect(body.totals.triggered).toBe(0)
    expect(body.skipped).toContainEqual(expect.objectContaining({ reason: 'not_due' }))
    expect(runInserts).toHaveLength(0)
    expect(automationUpdates).toHaveLength(0)
  })

  it('TC-SCHED-04: an already-triggered one-shot is not duplicated', async () => {
    const { db, runInserts } = createDbMock({
      automations: [oneShotAutomation(new Date(Date.now() - 60 * 60 * 1000).toISOString())],
      existingRun: { id: 'run-existing', status: 'completed' },
    })
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await GET(new Request('http://localhost/api/automations/scheduled/run', {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    }))
    const body = await response.json()

    expect(body.totals.triggered).toBe(0)
    expect(body.skipped).toContainEqual(expect.objectContaining({ reason: 'already_triggered' }))
    expect(runInserts).toHaveLength(0)
  })

  it('TC-SCHED-05: service-role POST also uses the admin client for the cross-user sweep', async () => {
    const { db } = createDbMock({ automations: [] })
    vi.mocked(createAdminClient).mockReturnValue(db)

    const response = await POST(new Request('http://localhost/api/automations/scheduled/run', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    }))

    expect(response.status).toBe(200)
    expect(createAdminClient).toHaveBeenCalled()
  })
})
