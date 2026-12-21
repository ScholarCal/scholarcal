import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockEnqueueWorkflowDispatch = vi.fn()
const mockCheckLiveAvailability = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/workflows/orchestrator', () => ({
  cancelWorkflow: vi.fn(),
  confirmStep: vi.fn(),
  skipStep: vi.fn(),
  resolveConflictStep: vi.fn(),
}))
vi.mock('@/lib/workflows/dispatchQueue', () => ({
  enqueueWorkflowDispatch: (...args: unknown[]) => mockEnqueueWorkflowDispatch(...args),
}))
vi.mock('@/lib/scheduling/liveAvailability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/scheduling/liveAvailability')>()),
  checkLiveAvailability: (...args: unknown[]) => mockCheckLiveAvailability(...args),
}))

import { POST } from './route'

const originalServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const workflowId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'

type Step = {
  id: string
  action: string
  params: Record<string, unknown>
}

function makeSupabase({
  status = 'planning',
  steps,
  localConflicts = [],
  started = true,
}: {
  status?: string
  steps: Step[]
  localConflicts?: Array<Record<string, unknown>>
  started?: boolean
}) {
  const stepUpdate = vi.fn(() => {
    const chain: any = {
      eq: vi.fn(() => chain),
      error: null,
    }
    return chain
  })
  const update = vi.fn(() => {
    const chain: any = {
      eq: vi.fn(() => chain),
      select: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({
        data: started ? { id: workflowId } : null,
        error: null,
      })),
    }
    return chain
  })

  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_settings' || table === 'user_rules') {
        const chain: any = { select: () => chain, eq: () => chain, single: () => ({ data: {} }), data: [] }
        return chain
      }
      if (table === 'workflows') {
        return {
          select: vi.fn(() => {
            const chain: any = {
              eq: vi.fn(() => chain),
              single: vi.fn(async () => ({ data: { id: workflowId, user_id: userId, status }, error: null })),
              maybeSingle: vi.fn(async () => ({ data: { status: started ? status : 'running' }, error: null })),
            }
            return chain
          }),
          update,
        }
      }
      if (table === 'workflow_steps') {
        const chain: any = {
          select: vi.fn(() => chain),
          update: stepUpdate,
          eq: vi.fn(() => chain),
          order: vi.fn(async () => ({ data: steps, error: null })),
        }
        return chain
      }
      if (table === 'user_events') {
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          in: vi.fn(() => chain),
          or: vi.fn(() => chain),
          lt: vi.fn(() => chain),
          gt: vi.fn(async () => ({ data: localConflicts, error: null })),
        }
        return chain
      }
      throw new Error(`Unexpected table: ${table}`)
    }),
  }

  return { supabase, update, stepUpdate }
}

function confirmAllRequest(extra: Record<string, unknown> = {}) {
  return new Request(`http://localhost/api/assistant/workflow/${workflowId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'confirm_all', ...extra }),
  })
}

function timedStep(id: string, title: string, start: string, end: string): Step {
  return {
    id,
    action: 'create_event',
    params: {
      title,
      date: '2026-07-21',
      start_time: start,
      end_time: end,
      timezone: 'America/New_York',
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  mockEnqueueWorkflowDispatch.mockResolvedValue({ id: 'dispatch-1' })
  mockCheckLiveAvailability.mockResolvedValue({
    verified: true,
    available: true,
    checked_at: '2026-07-20T20:00:00.000Z',
    providers: [],
    conflicts: [],
  })
})

afterAll(() => {
  if (originalServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
  else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRoleKey
})

describe('POST /api/assistant/workflow/[id] confirm_all', () => {
  it('rechecks availability and enqueues one durable batch execution', async () => {
    const steps = [
      timedStep('step-1', 'Sign Life Insurance Policy', '09:00', '09:30'),
      timedStep('step-2', 'CEN Homework', '10:00', '11:30'),
    ]
    const { supabase, update, stepUpdate } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ status: 'running', queued: true })
    // One availability check spanning every proposed window, not one per
    // step — regression coverage for the N+1 pattern that caused confirm-time
    // slowness/503s on multi-item batches (see route.ts's timedWindows block).
    expect(mockCheckLiveAvailability).toHaveBeenCalledTimes(1)
    expect(stepUpdate).toHaveBeenCalledWith({ trust_level: 'auto' })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'running' }))
    expect(mockEnqueueWorkflowDispatch).toHaveBeenCalledOnce()
  })

  it('checks live availability once across the full span and attributes a conflict to the right step', async () => {
    const steps = [
      timedStep('step-1', 'Sign Life Insurance Policy', '09:00', '09:30'),
      timedStep('step-2', 'CEN Homework', '10:00', '11:30'),
      timedStep('step-3', 'Pack For Trip', '18:00', '19:00'),
    ]
    const { supabase } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })
    // Conflict overlaps only step-2's 10:00-11:30 window (America/New_York = 14:00-15:30 UTC).
    mockCheckLiveAvailability.mockResolvedValue({
      verified: true,
      available: false,
      checked_at: '2026-07-20T20:00:00.000Z',
      providers: [{ provider: 'google', state: 'verified', checked_calendar_count: 1, checked_at: '2026-07-20T20:00:00.000Z', error: null }],
      conflicts: [{ provider: 'google', calendar_id: 'primary', start: '2026-07-21T14:15:00.000Z', end: '2026-07-21T15:00:00.000Z' }],
    })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(mockCheckLiveAvailability).toHaveBeenCalledTimes(1)
    const [, , calledWindow] = mockCheckLiveAvailability.mock.calls[0]
    // Spans step-1's 09:00 start through step-3's 19:00 end (both America/New_York), not any single step's own window.
    expect(calledWindow.start.toISOString()).toBe('2026-07-21T13:00:00.000Z')
    expect(calledWindow.end.toISOString()).toBe('2026-07-21T23:00:00.000Z')

    expect(response.status).toBe(409)
    expect(body.code).toBe('BATCH_AVAILABILITY_CHANGED')
    expect(body.conflicts).toHaveLength(1)
    expect(body.conflicts[0]).toMatchObject({ proposed_step_id: 'step-2', proposed_title: 'CEN Homework' })
  })

  it('rejects the batch when local availability changed after proposal', async () => {
    const steps = [timedStep('step-1', 'CEN Homework', '10:00', '11:30')]
    const { supabase, update } = makeSupabase({
      steps,
      localConflicts: [{ id: 'event-1', title: 'New conflict', start_time: '2026-07-21T14:15:00Z', end_time: '2026-07-21T15:00:00Z' }],
    })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('BATCH_AVAILABILITY_CHANGED')
    expect(update).not.toHaveBeenCalled()
    expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
  })

  it('names the overlapping event instead of a generic availability message', async () => {
    const steps = [timedStep('step-1', 'Pedagogy Session', '14:30', '15:20')]
    const calculus = { title: 'Methods of Calculus', start_time: '2026-07-21T19:00:00Z', end_time: '2026-07-21T19:50:00Z' }
    const { supabase, update } = makeSupabase({
      steps,
      localConflicts: [{ id: 'calc-1', ...calculus }, { id: 'calc-2', ...calculus }],
    })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('BATCH_AVAILABILITY_CHANGED')
    expect(body.error).toBe(
      'I can’t add this schedule as proposed: “Pedagogy Session” (Tuesday, July 21, 2:30 PM–3:20 PM) overlaps “Methods of Calculus” (3:00 PM–3:50 PM). Nothing was added. Tell me a different time for it, or ask me to schedule it anyway.',
    )
    expect(update).not.toHaveBeenCalled()
  })

  it('fails closed when a connected calendar cannot be verified', async () => {
    const privateCalendarId = 'private-import-id@import.calendar.google.com'
    const steps = [timedStep('step-1', 'Pack For Trip', '12:00', '13:00')]
    const { supabase, update } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })
    mockCheckLiveAvailability.mockResolvedValue({
      verified: false,
      available: false,
      checked_at: '2026-07-20T20:00:00.000Z',
      providers: [{
        provider: 'google',
        state: 'failed',
        checked_calendar_count: 1,
        checked_at: '2026-07-20T20:00:00.000Z',
        error: `GOOGLE_FREEBUSY_CALENDAR_ERROR:${privateCalendarId}`,
      }],
      conflicts: [],
    })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body.code).toBe('BATCH_AVAILABILITY_UNVERIFIED')
    expect(body.error).toContain('Google Calendar')
    expect(JSON.stringify(body)).not.toContain(privateCalendarId)
    expect(update).not.toHaveBeenCalled()
    expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
  })

  it('names Calendly safely when its availability cannot be verified', async () => {
    const privateDetail = 'private Calendly token failure'
    const steps = [timedStep('step-1', 'Driving lesson', '12:00', '13:00')]
    const { supabase, update } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })
    mockCheckLiveAvailability.mockResolvedValue({
      verified: false,
      available: false,
      checked_at: '2026-07-20T20:00:00.000Z',
      providers: [{
        provider: 'calendly',
        state: 'failed',
        checked_calendar_count: 1,
        checked_at: '2026-07-20T20:00:00.000Z',
        error: privateDetail,
      }],
      conflicts: [],
    })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body.code).toBe('BATCH_AVAILABILITY_UNVERIFIED')
    expect(body.error).toContain('Calendly')
    expect(body.error).not.toContain('undefined')
    expect(JSON.stringify(body)).not.toContain(privateDetail)
    expect(update).not.toHaveBeenCalled()
    expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
  })

  it('explains when a proposal is taken by a Calendly booking', async () => {
    const bookingTitle = 'Private customer name'
    const steps = [timedStep('step-1', 'Driving lesson', '12:00', '13:00')]
    const { supabase, update } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })
    mockCheckLiveAvailability.mockResolvedValue({
      verified: true,
      available: false,
      checked_at: '2026-07-20T20:00:00.000Z',
      providers: [{
        provider: 'calendly',
        state: 'verified',
        checked_calendar_count: 1,
        checked_at: '2026-07-20T20:00:00.000Z',
        error: null,
      }],
      conflicts: [{
        provider: 'calendly',
        calendar_id: 'calendly',
        start: '2026-07-21T16:15:00.000Z',
        end: '2026-07-21T17:00:00.000Z',
        kind: 'calendly',
        title: bookingTitle,
      }],
    })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('BATCH_AVAILABILITY_CHANGED')
    expect(body.error).toContain('taken by a Calendly booking')
    expect(JSON.stringify(body)).not.toContain(bookingTitle)
    expect(update).not.toHaveBeenCalled()
    expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
  })

  it('accepts inclusive multi-day all-day steps without requiring clock times', async () => {
    const steps: Step[] = [{
      id: 'step-1',
      action: 'create_event',
      params: {
        title: 'Jamaica Trip',
        date: '2026-07-21',
        end_date: '2026-08-20',
        all_day: true,
        timezone: 'America/New_York',
      },
    }]
    const { supabase } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })

    expect(response.status).toBe(200)
    expect(mockCheckLiveAvailability).not.toHaveBeenCalled()
    expect(mockEnqueueWorkflowDispatch).toHaveBeenCalledOnce()
  })

  it.each([false, true])('AST-056 verifies a replacement before dispatch (tampered=%s)', async tampered => {
    const { findBatchProposalConflicts } = await import('@/lib/scheduling/batchProposalConflicts')
    const { clashChoices } = await import('@/lib/scheduling/clashChoices')
    const { DEFAULT_SCHEDULING_PREFERENCES } = await import('@/lib/scheduling/schedulingPreferences')
    const steps = [timedStep('a','Lab','10:00','11:00'), timedStep('b','Run','10:15','11:15')]
    const { supabase, stepUpdate } = makeSupabase({ steps })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })
    const check = await findBatchProposalConflicts(supabase, userId, steps, 7)
    if (check.status !== 'checked') throw Error('missing preview')
    const decisions = clashChoices(check, steps, DEFAULT_SCHEDULING_PREFERENCES)
    expect(decisions[0].slot).toBeDefined()
    if (tampered) decisions[0].slot!.date = '2099-01-01'
    const response = await POST(confirmAllRequest({ override_conflicts: true, decisions }), { params: Promise.resolve({ id: workflowId }) })
    expect(response.status).toBe(tampered ? 409 : 200)
    expect(mockEnqueueWorkflowDispatch).toHaveBeenCalledTimes(tampered ? 0 : 1)
    if (tampered) expect(stepUpdate).not.toHaveBeenCalled()
    else expect(stepUpdate).toHaveBeenCalledWith({ params: expect.objectContaining(decisions[0].slot!) })
  })

  describe('AST-019 Schedule anyway', () => {
    const classRow = { id: 'dsa-1', title: 'Data Structures & Algorithms Analysis Python', start_time: '2026-07-21T18:00:00Z', end_time: '2026-07-21T19:50:00Z' }

    it('TC-AST-019-01: adds a clashing batch when the owner taps Schedule anyway, recording the override on each step', async () => {
      const steps = [
        timedStep('step-1', 'Study', '12:00', '15:00'),
        timedStep('step-2', 'Gym', '15:00', '16:00'),
      ]
      const { supabase, update, stepUpdate } = makeSupabase({ steps, localConflicts: [classRow] })
      mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

      const response = await POST(confirmAllRequest({ override_conflicts: true }), { params: Promise.resolve({ id: workflowId }) })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toMatchObject({ status: 'running', queued: true })
      // Same write path as a normal confirm: steps get `force`, the workflow
      // starts and one durable dispatch runs it.
      const paramUpdates = (stepUpdate.mock.calls as unknown[][])
        .map(([values]) => values as { params?: Record<string, any> })
        .filter((values) => values.params)
      expect(paramUpdates).toHaveLength(2)
      const studyParams = paramUpdates[0].params!
      expect(studyParams).toMatchObject({ title: 'Study', force: true })
      expect(studyParams.conflict_override).toMatchObject({ approved: true, source: 'button' })
      expect(studyParams.conflict_override.conflicts).toEqual([
        expect.objectContaining({ title: 'Data Structures & Algorithms Analysis Python' }),
      ])
      expect(paramUpdates[1].params).toMatchObject({ title: 'Gym', force: true })
      expect(paramUpdates[1].params!.conflict_override.conflicts).toEqual([
        expect.objectContaining({ title: 'Data Structures & Algorithms Analysis Python' }),
      ])
      expect(stepUpdate).toHaveBeenCalledWith({ trust_level: 'auto' })
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'running' }))
      expect(mockEnqueueWorkflowDispatch).toHaveBeenCalledOnce()
    })

    it('TC-AST-020-06: confirms a batch the owner pre-approved in the conversation ("it can overlap") without the flag', async () => {
      const approved = (step: Step): Step => ({
        ...step,
        params: { ...step.params, force: true, conflict_override: { approved: true, source: 'model', reason: 'it can overlap', approved_at: '2026-07-20T20:00:00.000Z', conflicts: [] } },
      })
      const steps = [approved(timedStep('step-1', 'Study', '12:00', '15:00'))]
      const { supabase, update } = makeSupabase({ steps, localConflicts: [classRow] })
      mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

      const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })

      expect(response.status).toBe(200)
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'running' }))
      expect(mockEnqueueWorkflowDispatch).toHaveBeenCalledOnce()
    })

    it('TC-AST-019-03: a model-style `force` alone is not an approval — the clash is still refused', async () => {
      const steps: Step[] = [{ ...timedStep('step-1', 'Study', '12:00', '15:00'), params: { ...timedStep('step-1', 'Study', '12:00', '15:00').params, force: true } }]
      const { supabase, update } = makeSupabase({ steps, localConflicts: [classRow] })
      mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

      const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })

      expect(response.status).toBe(409)
      expect(update).not.toHaveBeenCalled()
      expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
    })
  })

  it('is idempotent when a concurrent confirmation already started the workflow', async () => {
    const steps = [timedStep('step-1', 'CEN Homework', '10:00', '11:30')]
    const { supabase } = makeSupabase({ steps, started: false })
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: userId } })

    const response = await POST(confirmAllRequest(), { params: Promise.resolve({ id: workflowId }) })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ status: 'running', idempotent: true })
    expect(mockEnqueueWorkflowDispatch).not.toHaveBeenCalled()
  })
})
