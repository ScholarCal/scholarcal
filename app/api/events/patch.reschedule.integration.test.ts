import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))
vi.mock('@/lib/scheduling/liveAvailability', () => ({ checkLiveAvailability: vi.fn() }))
vi.mock('@/lib/scheduling/eventCommands', () => ({
  claimEventCommand: vi.fn(async () => ({ state: 'claimed', commandId: null, compatibilityMode: true })),
  failEventCommand: vi.fn(),
}))
vi.mock('@/lib/scheduling/providerDestinations', () => ({
  propagateProviderReplicaMutation: vi.fn(async () => []),
  createProviderReplicas: vi.fn(), resolveCalendarDestinations: vi.fn(),
}))
vi.mock('@/lib/notifications/reminderQueue', () => ({
  syncEventReminderQueue: vi.fn(async () => ({})), normalizeReminderSchedule: vi.fn(() => []),
}))

import { PATCH } from './route'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
const id = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const userId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'
let event: Record<string, any>
let localConflicts: any[]
let blockUpdates: any[]
let blockError: string | null

// Model SELECT projection and optimistic version matching: returning a full
// fixture for every SELECT hid the missing current version and timestamps.
function db() {
  return { from(table: string) {
    let columns = '*', patch: any, filters: Array<[string, unknown]> = []
    const result = () => {
      if (table === 'user_settings') return { data: { timezone: 'America/New_York' }, error: null }
      if (table === 'task_blocks') { blockUpdates.push({ patch, filters }); return { data: null, error: blockError ? { message: blockError } : null } }
      if (table !== 'user_events') return { data: null, error: null }
      if (!filters.every(([key, value]) => event[key] === value)) return { data: null, error: null }
      if (patch) event = { ...event, ...patch }
      const data = columns === '*' ? { ...event } : Object.fromEntries(columns.split(',').map(key => [key, event[key]]))
      return { data, error: null }
    }
    const builder: any = {
      select: (value: string) => { columns = value; return builder },
      eq: (key: string, value: unknown) => { filters.push([key, value]); return builder },
      neq: () => builder, in: () => builder, lt: () => builder,
      gt: async () => ({ data: localConflicts, error: null }),
      update: (value: any) => { patch = value; return builder },
      insert: async () => ({ error: null }),
      maybeSingle: async () => result(),
      then: (resolve: any) => Promise.resolve(result()).then(resolve),
    }
    return builder
  } }
}
function request(data: Record<string, unknown>) {
  return new Request('http://localhost/api/events', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...data }) })
}
beforeEach(() => {
  vi.clearAllMocks()
  event = { id, user_id: userId, title: 'COP session', shared_calendar_id: null, status: 'scheduled', version: 3, all_day: false, start_time: '2026-09-19T08:00:00+00:00', end_time: '2026-09-19T09:30:00+00:00' }
  localConflicts = []
  blockUpdates = []
  blockError = null
  vi.mocked(authenticateRequest).mockResolvedValue({ supabase: db(), user: { id: userId }, authMode: 'cookie' } as any)
  vi.mocked(checkLiveAvailability).mockResolvedValue({ available: true, verified: true, checked_at: '', providers: [], conflicts: [] })
})

describe('event rescheduling with actual access lookup', () => {
  it('TCT-029 moves linked agent work independently of the recipient personal availability', async () => {
    event.contract_id = 'linked-contract'
    event.status = 'agent_job'
    localConflicts = [{ id: 'personal' }]
    const times = { start_time: '2026-09-19T16:00:00.000Z', end_time: '2026-09-19T16:30:00.000Z' }
    expect((await PATCH(request(times))).status).toBe(200)
    expect(event).toMatchObject({ ...times, contract_id: 'linked-contract', status: 'agent_job' })
    expect(checkLiveAvailability).not.toHaveBeenCalled()
  })

  it('saves the AM-to-PM edit and a second edit using the latest version', async () => {
    const first = await PATCH(request({ start_time: '2026-09-19T20:00:00.000Z', end_time: '2026-09-19T21:30:00.000Z' }))
    expect(first.status).toBe(200)
    expect(event.version).toBe(4)
    expect(event.start_time).toBe('2026-09-19T20:00:00.000Z')
    expect((await PATCH(request({ title: 'Updated COP session' }))).status).toBe(200)
    expect(event.version).toBe(5)
  })

  it('does not recheck conflicts when the submitted timestamps are unchanged', async () => {
    expect((await PATCH(request({ title: 'COP', start_time: '2026-09-19T08:00:00.000Z', end_time: '2026-09-19T09:30:00.000Z', all_day: false }))).status).toBe(200)
    expect(checkLiveAvailability).not.toHaveBeenCalled()
  })

  it('returns the conflicting original session, then saves only with explicit override', async () => {
    localConflicts = [{ id: 'original-session', title: 'COP session', start_time: '2026-09-19T20:00:00Z', end_time: '2026-09-19T22:00:00Z' }]
    const times = { start_time: '2026-09-19T20:00:00.000Z', end_time: '2026-09-19T21:30:00.000Z' }
    const blocked = await PATCH(request(times))
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ code: 'SCHEDULE_CONFLICT', requires_override: true, conflicts: localConflicts })
    expect(event.version).toBe(3)
    expect((await PATCH(request({ ...times, availability_override: true }))).status).toBe(200)
    expect(event.availability_verification).toBe('overridden')
  })

  it('recognizes the current provider window despite different ISO offset formatting', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValue({ available: false, verified: true, checked_at: '', providers: [], conflicts: [{ provider: 'google', calendar_id: 'primary', start: '2026-09-19T08:00:00Z', end: '2026-09-19T09:30:00Z' }] })
    expect((await PATCH(request({ end_time: '2026-09-19T09:45:00.000Z' }))).status).toBe(200)
  })

  it('keeps the linked task block in sync with its calendar event', async () => {
    event.kind = 'task_block'
    const times = { start_time: '2026-09-19T20:00:00.000Z', end_time: '2026-09-19T21:30:00.000Z' }
    expect((await PATCH(request(times))).status).toBe(200)
    expect(blockUpdates).toEqual([{ patch: expect.objectContaining(times), filters: [['user_event_id', id], ['user_id', userId]] }])
  })

  it('reports a task synchronization failure without claiming the saved event failed', async () => {
    event.kind = 'task_block'
    blockError = 'Task sync unavailable'
    const response = await PATCH(request({ end_time: '2026-09-19T09:45:00.000Z' }))
    expect(response.status).toBe(200)
    expect((await response.json()).receipt).toMatchObject({ state: 'partially_synced', warnings: expect.arrayContaining(['Study block synchronization failed: Task sync unavailable']) })
  })

  it('rejects a partial start edit whose unchanged end would precede it', async () => {
    expect((await PATCH(request({ start_time: '2026-09-19T20:00:00.000Z' }))).status).toBe(400)
    expect(event.version).toBe(3)
  })
})
