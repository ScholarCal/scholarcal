import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticate = vi.hoisted(() => vi.fn())
const cancelEvent = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))
vi.mock('@/app/api/events/route', () => ({ DELETE: cancelEvent }))

import { POST } from './route'

const WORKFLOW_ID = '018f4ad4-5f84-7a7b-8c9d-0123456789ab'
const EVENT_ONE = '018f4ad4-5f84-7a7b-8c9d-0123456789ac'
const EVENT_TWO = '018f4ad4-5f84-7a7b-8c9d-0123456789ad'

type Fixture = {
  workflow?: Record<string, unknown> | null
  workflowError?: { message: string } | null
  steps?: Array<Record<string, unknown>>
  stepsError?: { message: string } | null
}

function thenable<T>(result: T) {
  const builder: any = {}
  builder.eq = vi.fn(() => builder)
  builder.then = (resolve: (value: T) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return builder
}

function fakeDb(fixture: Fixture = {}) {
  const workflowLookup = thenable({
    data: fixture.workflow === undefined
      ? { id: WORKFLOW_ID, user_id: 'user-1', status: 'completed', created_at: new Date().toISOString() }
      : fixture.workflow,
    error: fixture.workflowError ?? null,
  })
  workflowLookup.maybeSingle = vi.fn(() => Promise.resolve({
    data: fixture.workflow === undefined
      ? { id: WORKFLOW_ID, user_id: 'user-1', status: 'completed', created_at: new Date().toISOString() }
      : fixture.workflow,
    error: fixture.workflowError ?? null,
  }))

  const stepLookup = thenable({
    data: fixture.steps ?? [
      { id: 'step-1', result: { eventId: EVENT_ONE } },
      { id: 'step-2', result: { eventId: EVENT_TWO } },
    ],
    error: fixture.stepsError ?? null,
  })
  const updateQuery = thenable({ data: null, error: null })
  const update = vi.fn(() => updateQuery)
  const from = vi.fn((table: string) => {
    if (table === 'workflows') {
      return {
        select: vi.fn(() => workflowLookup),
        update,
      }
    }
    if (table === 'workflow_steps') return { select: vi.fn(() => stepLookup) }
    throw new Error(`Unexpected table: ${table}`)
  })
  return { from, update }
}

function request() {
  return new Request(`https://scholarcal.com/api/public/v1/assistant/workflows/${WORKFLOW_ID}/undo`, {
    method: 'POST',
    headers: { Authorization: 'Bearer sc-test' },
  })
}

function invoke() {
  return POST(request(), { params: Promise.resolve({ id: WORKFLOW_ID }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  cancelEvent.mockResolvedValue(Response.json({ success: true, receipt: { state: 'committed' } }))
})

describe('POST workflow undo', () => {
  it('requires owner authentication with agent:write', async () => {
    authenticate.mockResolvedValue(null)
    const response = await invoke()
    expect(response.status).toBe(401)
    expect(cancelEvent).not.toHaveBeenCalled()
  })

  it('refuses a workflow that is still running', async () => {
    const db = fakeDb({
      workflow: { id: WORKFLOW_ID, user_id: 'user-1', status: 'running', created_at: new Date().toISOString() },
    })
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const response = await invoke()
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'WORKFLOW_NOT_UNDOABLE' })
  })

  it('enforces the seven-day undo window', async () => {
    const db = fakeDb({
      workflow: {
        id: WORKFLOW_ID,
        user_id: 'user-1',
        status: 'completed',
        created_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
      },
    })
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const response = await invoke()
    expect(response.status).toBe(410)
    expect(cancelEvent).not.toHaveBeenCalled()
  })

  it('refuses to infer event ids when completed-step receipts are absent', async () => {
    const db = fakeDb({ steps: [{ id: 'step-1', result: null }] })
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const response = await invoke()
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'WORKFLOW_HAS_NO_UNDO_RECEIPTS' })
    expect(cancelEvent).not.toHaveBeenCalled()
  })

  it('deduplicates receipt-backed ids, cancels each event, and marks the workflow cancelled', async () => {
    const db = fakeDb({
      steps: [
        { id: 'step-1', result: { eventId: EVENT_ONE } },
        { id: 'step-2', result: { eventId: EVENT_ONE } },
        { id: 'step-3', result: { eventId: EVENT_TWO } },
      ],
    })
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const response = await invoke()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ success: true, canceled_event_ids: [EVENT_ONE, EVENT_TWO] })
    expect(cancelEvent).toHaveBeenCalledTimes(2)
    for (const [cancelRequest] of vi.mocked(cancelEvent).mock.calls) {
      expect((cancelRequest as Request).headers.get('authorization')).toBe('Bearer sc-test')
      expect(new URL((cancelRequest as Request).url).searchParams.get('command_id')).toMatch(/^[0-9a-f-]{36}$/i)
    }
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
  })

  it('is idempotent after a successful undo', async () => {
    const db = fakeDb({
      workflow: { id: WORKFLOW_ID, user_id: 'user-1', status: 'cancelled', created_at: new Date().toISOString() },
    })
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const response = await invoke()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, idempotent: true })
    expect(cancelEvent).not.toHaveBeenCalled()
  })

  it('returns 207 and leaves workflow state intact on partial cancellation', async () => {
    const db = fakeDb()
    authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    cancelEvent
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ error: 'provider failure' }, { status: 502 }))
    const response = await invoke()
    const body = await response.json()

    expect(response.status).toBe(207)
    expect(body.success).toBe(false)
    expect(body.canceled_event_ids).toEqual([EVENT_ONE])
    expect(body.warnings).toEqual([`Could not cancel ${EVENT_TWO}`])
    expect(db.update).not.toHaveBeenCalled()
  })
})
