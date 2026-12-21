import { expect, it, vi } from 'vitest'
import { GET } from './route'

const { auth, tier } = vi.hoisted(() => ({ auth: vi.fn(), tier: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: tier }))
const { admin } = vi.hoisted(() => ({ admin: { current: null as any } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin.current }))
const request = new Request('http://localhost/api/companion')

it('requires an authenticated paid account before reading reminders', async () => {
  auth.mockResolvedValueOnce(null)
  expect((await GET(request)).status).toBe(401)
  auth.mockResolvedValueOnce({ user: { id: 'student' } })
  tier.mockResolvedValueOnce('free')
  expect((await GET(request)).status).toBe(403)
})

it('TC-PRC-CMP-01: gates reminders on the desktopCompanion capability (Plus and Pro tiers, not Free)', async () => {
  const empty = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: () => ({ data: [] }) }
  for (const [plan, status] of [['free', 403], ['pro', 200], ['max', 200], ['team_pro', 200], ['team_max', 200], ['dev', 200]] as const) {
    auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from: () => empty } })
    tier.mockResolvedValueOnce(plan)
    expect((await GET(request)).status, plan).toBe(status)
  }
})

it('returns delivered event reminders and deadlines scoped to the signed-in student', async () => {
  const eq = vi.fn().mockReturnThis()
  const query = (rows: unknown[]) => ({
    select: vi.fn().mockReturnThis(), eq, in: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: () => ({ data: rows }),
  })
  const due = new Date(Date.now() + 5 * 60000).toISOString()
  const from = vi.fn().mockReturnValueOnce(query([{ id: 'legacy', body: 'Lab starts now.' },
    { id: 'job', body: 'Math starts in 5 minutes.', payload: {
      kind: 'event_reminder', title: 'Math', event_id: 'math', start_time: due,
    } }]))
    .mockReturnValueOnce(query([{ id: 'task', title: 'Problem set', due_at: due }]))
  auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from } })
  tier.mockResolvedValueOnce('pro')
  const response = await GET(request)
  expect(response.status).toBe(200)
  expect(eq.mock.calls.filter(([col, id]) => col === 'user_id' && id === 'student')).toHaveLength(2)
  expect(await response.json()).toEqual({ userId: 'student', capabilities: { ask: false, prep: false }, hidden_calendar_ids: null, reminders: [
    { id: 'legacy', text: '🗓️ Lab starts now.' },
    { id: 'job', text: '🗓️ Math starts in 5 minutes.', card: { kind: 'event', id: 'math', title: 'Math', starts: Date.parse(due) } },
    { id: 'task' + due, text: '⏰ Problem set is due in 5 min.', card: { kind: 'task', id: 'task', title: 'Problem set', starts: Date.parse(due) } },
  ] })
})

it('TC-CMP-REC-POLL-01: with agent recording on, the poll marks the companion connected and hands over the pending request', async () => {
  const { fakeRecordingDb } = await import('@/lib/companion/testFakeDb')
  vi.stubEnv('AGENT_COMPANION_RECORDING_ENABLED', '1')
  try {
    const now = Date.now()
    admin.current = fakeRecordingDb({ requests: [
      { id: 'req-1', user_id: 'student', status: 'pending', title: 'Sync', requester_label: 'Warden', created_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 60_000).toISOString() },
      { id: 'req-x', user_id: 'someone-else', status: 'pending', title: 'Theirs', requester_label: 'Warden', created_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 60_000).toISOString() },
    ] })
    const empty = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: () => ({ data: [] }) }
    auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from: () => empty } })
    tier.mockResolvedValueOnce('pro')
    const body = await (await GET(request)).json()
    expect(body.recordingRequest).toEqual({ id: 'req-1', title: 'Sync', requester: 'Warden', expiresAt: expect.any(String) })
    expect(admin.current.rpcCalls).toEqual([{ name: 'touch_companion_presence', args: expect.objectContaining({ p_user_id: 'student' }) }])
  } finally {
    vi.unstubAllEnvs()
  }
})

it('TC-CMP-REC-POLL-02: with agent recording off (default) the poll touches no new tables', async () => {
  admin.current = { from: () => { throw new Error('must not be reached') }, rpc: () => { throw new Error('must not be reached') } }
  const empty = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: () => ({ data: [] }) }
  auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from: () => empty } })
  tier.mockResolvedValueOnce('pro')
  const response = await GET(request)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ userId: 'student', capabilities: { ask: false, prep: false }, hidden_calendar_ids: null, reminders: [] })
})

it('TC-CMP-PREP-GATE-02: dev and Pro accounts get the ask and prep capabilities; Plus does not', async () => {
  const empty = { select: () => empty, eq: () => empty, in: () => empty, gte: () => empty, lte: () => empty, order: () => empty, limit: () => ({ data: [] }) }
  for (const [plan, allowed] of [['dev', true], ['max', true], ['team_max', true], ['pro', false], ['team_pro', false]] as const) {
    auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from: () => empty } })
    tier.mockResolvedValueOnce(plan)
    const response = await GET(new Request('http://localhost/api/companion'))
    expect((await response.json()).capabilities).toEqual({ ask: allowed, prep: allowed })
  }
})

it('TC-CMP-CAL-02: reminders skip the calendars unticked for the companion, with a theme emoji', async () => {
  const due = new Date(Date.now() + 5 * 60000).toISOString()
  const rows = (data: unknown) => { const q: any = { select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, limit: () => ({ data }), maybeSingle: async () => ({ data }) }; q.then = (resolve: (v: unknown) => void) => resolve({ data }); return q }
  const reminder = (id: string, event: string, title: string) => ({ id, body: title + ' starts in 15 minutes.', payload: { kind: 'event_reminder', event_id: event, title, start_time: due } })
  const tables: Record<string, unknown> = {
    notification_queue: [reminder('r1', 'bible', 'Young Adult Bible Study'), reminder('r2', 'gcal', 'Standup sync')],
    tasks: [],
    user_settings: { companion_hidden_calendar_ids: ['external:google:ethan@gmail.com'] },
    user_events: [{ id: 'bible', shared_calendar_id: null }],
    external_events: [{ id: 'gcal', provider: 'google', external_calendar_id: 'ethan@gmail.com' }],
  }
  auth.mockResolvedValueOnce({ user: { id: 'student' }, supabase: { from: (table: string) => rows(tables[table]) } })
  tier.mockResolvedValueOnce('dev')
  const body = await (await GET(request)).json()
  expect(body.hidden_calendar_ids).toEqual(['external:google:ethan@gmail.com'])
  expect(body.reminders.map((r: { text: string }) => r.text)).toEqual(['✝️ Young Adult Bible Study starts in 15 minutes.'])
})
