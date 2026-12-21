import { beforeEach, describe, expect, it, vi } from 'vitest'

const commitEvent = vi.hoisted(() => vi.fn())
vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent }))

import { createWorkflow, runWorkflow, confirmStep, skipStep, cancelWorkflow, resolveConflictStep } from './orchestrator'

// ── Supabase mock factory ────────────────────────────────────────────────────

type StepRow = {
  id: string
  workflow_id: string
  step_order: number
  action: string
  params: Record<string, unknown>
  status: string
  result: Record<string, unknown> | null
  trust_level: string
  error: string | null
  started_at: string | null
  completed_at: string | null
}

function createMock(options: {
  workflowId?: string
  steps?: StepRow[]
  trustOverride?: { action: string; trust_level: string } | null
  workflowStatus?: string
}) {
  const wfId = options.workflowId ?? 'wf-001'
  const stepStatusFilter = vi.fn((_field: string, _values: string[]) => Promise.resolve({ error: null }))
  let steps = options.steps ?? []

  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'workflows') {
        return {
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(() => Promise.resolve({ data: { id: wfId }, error: null })),
            })),
          })),
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(() => Promise.resolve({ data: { status: options.workflowStatus ?? 'running' }, error: null })),
            })),
          })),
          update: vi.fn(() => ({
            eq: vi.fn(() => Promise.resolve({ error: null })),
          })),
        }
      }
      if (table === 'workflow_steps') {
        return {
          insert: vi.fn(() => Promise.resolve({ error: null })),
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(() => Promise.resolve({ data: steps, error: null })),
            })),
          })),
          update: vi.fn((_payload: any) => ({
            eq: vi.fn((field: string, value: string) => {
              // Update step status in our mock state
              const step = steps.find(s => s.id === value)
              if (step && _payload.status) {
                step.status = _payload.status
                if (_payload.result !== undefined) step.result = _payload.result
                if (_payload.error !== undefined) step.error = _payload.error
              }
              return {
                in: stepStatusFilter,
                then: (resolve: any) => Promise.resolve({ error: null }).then(resolve),
              }
            }),
          })),
        }
      }
      if (table === 'trust_config') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(() => Promise.resolve({
                  data: options.trustOverride ?? null,
                  error: null,
                })),
              })),
            })),
          })),
        }
      }
      if (table === 'user_rules') {
        // For evaluateRules — return empty rules (no restrictions)
        const b: any = {
          select: vi.fn(() => b),
          eq: vi.fn(() => b),
          order: vi.fn(() => b),
          then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
        }
        return b
      }
      if (table === 'user_events') {
        // For check_availability and create_event (conflict-alternative lookup) executors
        const b: any = {
          select: vi.fn(() => b),
          eq: vi.fn(() => b),
          in: vi.fn(() => b),
          or: vi.fn(() => b),
          lt: vi.fn(() => b),
          gt: vi.fn(() => b),
          order: vi.fn(() => b),
          then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
        }
        return b
      }
      if (table === 'user_settings') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(() => Promise.resolve({ data: { timezone: 'UTC' }, error: null })),
            })),
          })),
        }
      }
      // Default — audit_events, etc.
      return {
        insert: vi.fn(() => Promise.resolve({ error: null })),
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            single: vi.fn(() => Promise.resolve({ data: null, error: null })),
          })),
        })),
      }
    }),
  }

  return { supabase, wfId, stepStatusFilter }
}

beforeEach(() => vi.clearAllMocks())

// ── createWorkflow ───────────────────────────────────────────────────────────

describe('createWorkflow', () => {
  it('TC-WF-01: inserts workflow and steps', async () => {
    const { supabase, wfId } = createMock({})

    const id = await createWorkflow(supabase, 'user-1', 'Test message', [
      { action: 'check_availability', params: { date: '2026-03-01' } },
      { action: 'create_event', params: { title: 'Meeting' }, depends_on: [0] },
    ])

    expect(id).toBe(wfId)
    // Verify workflows table was called
    expect(supabase.from).toHaveBeenCalledWith('workflows')
    expect(supabase.from).toHaveBeenCalledWith('workflow_steps')
  })
})

// ── runWorkflow ──────────────────────────────────────────────────────────────

describe('runWorkflow', () => {
  it('TC-WF-02: auto-executes all auto-trust steps and completes', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'check_availability', params: { date: '2026-03-01', start_time: '14:00', end_time: '15:00' }, status: 'pending', result: null, trust_level: 'auto', error: null, started_at: null, completed_at: null },
    ]
    const { supabase } = createMock({ steps })

    const result = await runWorkflow(supabase, 'user-1', 'wf-001')

    expect(result.status).toBe('completed')
    expect(result.awaitingStep).toBeNull()
  })

  it('TC-WF-03: pauses on confirm-trust step', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'send_email', params: { to: ['a@b.com'], subject: 'Hi', body: 'Body' }, status: 'pending', result: null, trust_level: 'confirm', error: null, started_at: null, completed_at: null },
    ]
    const { supabase } = createMock({ steps })

    const result = await runWorkflow(supabase, 'user-1', 'wf-001')

    expect(result.status).toBe('awaiting_confirmation')
    expect(result.awaitingStep).not.toBeNull()
    expect(result.awaitingStep?.action).toBe('send_email')
  })

  it('TC-WF-04: skips denied steps', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'check_availability', params: { date: '2026-03-01', start_time: '14:00', end_time: '15:00' }, status: 'pending', result: null, trust_level: 'deny', error: null, started_at: null, completed_at: null },
    ]
    const { supabase } = createMock({ steps })

    const result = await runWorkflow(supabase, 'user-1', 'wf-001')

    expect(result.status).toBe('completed')
  })
})

// ── conflict pause/resume ────────────────────────────────────────────────────

describe('conflict pause/resume', () => {
  it('TC-WF-07: pauses (not fails) the workflow when create_event hits a conflict', async () => {
    commitEvent.mockResolvedValueOnce({
      success: false,
      conflict: true,
      conflicts: [{ title: 'Existing event', start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' }],
    })
    const steps: StepRow[] = [
      {
        id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'create_event',
        params: { title: 'Screen repair for Yaniv', date: '2026-07-26', start_time: '10:30', end_time: '12:00' },
        status: 'pending', result: null, trust_level: 'auto', error: null, started_at: null, completed_at: null,
      },
    ]
    const { supabase } = createMock({ steps })

    const result = await runWorkflow(supabase, 'user-1', 'wf-001')

    expect(result.status).toBe('awaiting_conflict_resolution')
    expect(result.awaitingStep?.action).toBe('create_event')
    expect((result.awaitingStep?.result as any)?.conflicts).toHaveLength(1)
  })

  it('TC-WF-08: resolveConflictStep(force) completes the step and workflow instead of leaving it failed', async () => {
    commitEvent.mockResolvedValueOnce({
      success: false,
      conflict: true,
      conflicts: [{ title: 'Existing event', start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' }],
    })
    const steps: StepRow[] = [
      {
        id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'create_event',
        params: { title: 'Screen repair for Yaniv', date: '2026-07-26', start_time: '10:30', end_time: '12:00' },
        status: 'pending', result: null, trust_level: 'auto', error: null, started_at: null, completed_at: null,
      },
    ]
    const { supabase } = createMock({ steps })
    await runWorkflow(supabase, 'user-1', 'wf-001')
    expect(steps[0].status).toBe('awaiting_conflict_resolution')

    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-1',
      event: { id: 'event-1', title: 'Screen repair for Yaniv', start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' },
    })

    const result = await resolveConflictStep(supabase, 'user-1', 'wf-001', 's1', 'force')

    expect(result.status).toBe('completed')
    expect(commitEvent).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ force: true }))
  })
})

// ── skipStep ─────────────────────────────────────────────────────────────────

describe('skipStep', () => {
  it('TC-WF-05: marks step skipped and resumes', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'send_email', params: {}, status: 'awaiting_confirmation', result: null, trust_level: 'confirm', error: null, started_at: null, completed_at: null },
    ]
    const { supabase } = createMock({ steps })

    const result = await skipStep(supabase, 'user-1', 'wf-001', 's1')

    // After skipping the only step, workflow should complete
    expect(result.status).toBe('completed')
  })
})

// ── confirmStep idempotence ──────────────────────────────────────────────────

describe('confirmStep duplicate delivery', () => {
  /**
   * Reproduces 2026-08-14. A send_email step completed at 19:22:34.911; a second
   * confirm for the same step arrived at 19:22:37.585, threw, dead-lettered, and
   * the user was told "Workflow failed at step: unknown error". The email had
   * already gone out — so the failure report invited a retry that would have
   * sent it twice.
   *
   * The dispatch queue is at-least-once and its dedupe index is partial
   * (`WHERE status IN ('queued','running','retry')`), so a completed job leaves
   * the index and an identical confirm can be inserted right behind it. The
   * handler has to absorb that.
   */
  it('TC-WF-09: a second confirm for a completed step succeeds instead of throwing', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'send_email', params: {}, status: 'completed', result: { messageId: 'abc123' }, trust_level: 'confirm', error: null, started_at: null, completed_at: '2026-08-14T19:22:34.911Z' },
    ]
    const { supabase } = createMock({ steps })

    const result = await confirmStep(supabase, 'user-1', 'wf-001', 's1')

    expect(result.workflowId).toBe('wf-001')
    expect(result.awaitingStep).toBeNull()
  })

  it('TC-WF-10: the duplicate does not re-run the step', async () => {
    // The whole point: re-executing would send the email a second time.
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'send_email', params: {}, status: 'completed', result: { messageId: 'abc123' }, trust_level: 'confirm', error: null, started_at: null, completed_at: '2026-08-14T19:22:34.911Z' },
    ]
    const { supabase } = createMock({ steps })
    commitEvent.mockClear()

    await confirmStep(supabase, 'user-1', 'wf-001', 's1')

    expect(commitEvent).not.toHaveBeenCalled()
    expect(steps[0].result).toEqual({ messageId: 'abc123' })
  })

  it('TC-WF-11: a failed or skipped step is also absorbed', async () => {
    for (const status of ['failed', 'skipped'] as const) {
      const steps: StepRow[] = [
        { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'send_email', params: {}, status, result: null, trust_level: 'confirm', error: 'boom', started_at: null, completed_at: null },
      ]
      const { supabase } = createMock({ steps })
      await expect(confirmStep(supabase, 'user-1', 'wf-001', 's1')).resolves.toBeDefined()
    }
  })

  it('TC-WF-12: a genuinely unknown step still throws', async () => {
    // Absorbing duplicates must not mean absorbing real mistakes.
    const { supabase } = createMock({ steps: [] })
    await expect(confirmStep(supabase, 'user-1', 'wf-001', 'does-not-exist'))
      .rejects.toThrow('Step not found or not awaiting confirmation')
  })
})

// ── cancelWorkflow ───────────────────────────────────────────────────────────

describe('cancelWorkflow', () => {
  it('TC-WF-06: cancels all pending steps', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'check_availability', params: {}, status: 'completed', result: { available: true }, trust_level: 'auto', error: null, started_at: null, completed_at: null },
      { id: 's2', workflow_id: 'wf-001', step_order: 1, action: 'send_email', params: {}, status: 'awaiting_confirmation', result: null, trust_level: 'confirm', error: null, started_at: null, completed_at: null },
    ]
    const { supabase } = createMock({ steps })

    const result = await cancelWorkflow(supabase, 'wf-001')

    expect(result.status).toBe('cancelled')
  })

  it('TC-WF-CANCEL-CONFLICT-01: cancelling closes a conflict-paused step, and a later Schedule anyway is a no-op that keeps it cancelled', async () => {
    const steps: StepRow[] = [
      { id: 's1', workflow_id: 'wf-001', step_order: 0, action: 'create_event', params: { title: 'Study block' }, status: 'awaiting_conflict_resolution', result: { suggestedTime: null }, trust_level: 'auto', error: null, started_at: null, completed_at: null },
    ]
    const { supabase, stepStatusFilter } = createMock({ steps })
    await cancelWorkflow(supabase, 'wf-001')
    expect(stepStatusFilter).toHaveBeenCalledWith('status', expect.arrayContaining(['awaiting_conflict_resolution']))

    // Even if the step row were still open, a cancelled workflow refuses the force.
    const cancelled = createMock({ steps, workflowStatus: 'cancelled' })
    commitEvent.mockClear()
    const stale = await resolveConflictStep(cancelled.supabase, 'user-1', 'wf-001', 's1', 'force')
    expect(stale.status).toBe('cancelled')
    expect(stale.awaitingStep).toBeNull()
    expect(commitEvent).not.toHaveBeenCalled()
  })
})

// ── send_email trust (SEC-013) ──────────────────────────────────────────────

describe('createWorkflow send_email trust', () => {
  it('asks before sending even when the owner saved auto for send_email', async () => {
    const { supabase } = createMock({ trustOverride: { action: 'send_email', trust_level: 'auto' } })
    await createWorkflow(supabase, 'user-1', 'Email Sam', [
      { action: 'send_email', params: { to: ['a@b.com'], subject: 'Hi', body: 'Body' } },
    ])
    const stepTable = supabase.from.mock.calls
      .map((call: any[], index: number) => ({ table: call[0], value: supabase.from.mock.results[index].value }))
      .find((entry: any) => entry.table === 'workflow_steps' && entry.value.insert.mock.calls.length > 0)
    expect(stepTable.value.insert.mock.calls[0][0]).toEqual([
      expect.objectContaining({ action: 'send_email', trust_level: 'confirm' }),
    ])
  })

  it('still skips a send_email the owner set to deny', async () => {
    const { supabase } = createMock({ trustOverride: { action: 'send_email', trust_level: 'deny' } })
    await createWorkflow(supabase, 'user-1', 'Email Sam', [
      { action: 'send_email', params: { to: ['a@b.com'], subject: 'Hi', body: 'Body' } },
    ])
    const stepTable = supabase.from.mock.calls
      .map((call: any[], index: number) => ({ table: call[0], value: supabase.from.mock.results[index].value }))
      .find((entry: any) => entry.table === 'workflow_steps' && entry.value.insert.mock.calls.length > 0)
    expect(stepTable.value.insert.mock.calls[0][0][0].trust_level).toBe('deny')
  })
})
