import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockScheduleTaskBlock = vi.fn()

vi.mock('@/lib/tasks/schedule', () => ({
  scheduleTaskBlock: (...args: any[]) => mockScheduleTaskBlock(...args),
}))

import {
  estimateStudyHours,
  planStudyBlocksForTask,
  shouldAutoPlanTask,
} from './studyTriggers'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('studyTriggers.ts', () => {
  it('TC-ST-01: auto-plans for Canvas assignments and exam-like manual tasks with due dates', () => {
    expect(shouldAutoPlanTask({
      title: 'Canvas assignment',
      due_at: '2026-03-20T15:00:00.000Z',
      source_type: 'canvas_assignment',
    })).toBe(true)

    expect(shouldAutoPlanTask({
      title: 'Physics Midterm',
      due_at: '2026-03-20T15:00:00.000Z',
      source_type: 'manual',
      priority: 'medium',
    })).toBe(true)

    expect(shouldAutoPlanTask({
      title: 'Read notes',
      due_at: null,
      source_type: 'manual',
      priority: 'high',
    })).toBe(false)
  })

  it('TC-ST-02: estimateStudyHours stays deterministic by trigger type', () => {
    expect(estimateStudyHours({ title: 'Biology Final Exam' })).toBe(6)
    expect(estimateStudyHours({ title: 'History Essay Draft' })).toBe(4)
    expect(estimateStudyHours({ title: 'Chemistry Lab Assignment' })).toBe(3)
    expect(estimateStudyHours({ title: 'Weekly Quiz' })).toBe(2)
    expect(estimateStudyHours({ title: 'Catch up', priority: 'high' })).toBe(4)
  })

  it('TC-ST-03: schedules generated study blocks and updates task metadata', async () => {
    const task = {
      id: 'task-1',
      user_id: 'user-1',
      title: 'Biology Final Exam',
      notes: 'Study chapters 1-6',
      due_at: '2026-03-06T23:59:00.000Z',
      priority: 'high',
      estimated_hours: 3,
      status: 'ready',
    }

    const taskMaybeSingle = vi.fn(() => Promise.resolve({ data: task, error: null }))
    const taskEqUser = vi.fn(() => ({ single: taskMaybeSingle }))
    const taskEqId = vi.fn(() => ({ eq: taskEqUser }))
    const taskSelect = vi.fn(() => ({ eq: taskEqId }))

    const taskBlocksIn = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const taskBlocksEqUser = vi.fn(() => ({ in: taskBlocksIn }))
    const taskBlocksEqTask = vi.fn(() => ({ eq: taskBlocksEqUser }))
    const taskBlocksSelect = vi.fn(() => ({ eq: taskBlocksEqTask }))

    const userEventsLte = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const userEventsGte = vi.fn(() => ({ lte: userEventsLte }))
    const userEventsNeq = vi.fn(() => ({ gte: userEventsGte }))
    const userEventsEq = vi.fn(() => ({ neq: userEventsNeq }))
    const userEventsSelect = vi.fn(() => ({ eq: userEventsEq }))

    const externalEventsLte = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const externalEventsGte = vi.fn(() => ({ lte: externalEventsLte }))
    const externalEventsEqStale = vi.fn(() => ({ gte: externalEventsGte }))
    const externalEventsEqUser = vi.fn(() => ({ eq: externalEventsEqStale }))
    const externalEventsSelect = vi.fn(() => ({ eq: externalEventsEqUser }))

    const updateSingle = vi.fn(() => Promise.resolve({ data: { ...task, study_plan_generated_at: '2026-03-01T10:00:00.000Z' }, error: null }))
    const updateEqUser = vi.fn(() => ({ select: vi.fn(() => ({ single: updateSingle })) }))
    const updateEqTask = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqTask }))

    const from = vi.fn((table: string) => {
      if (table === 'tasks') {
        if (taskSelect.mock.calls.length === 0) return { select: taskSelect }
        return { update }
      }
      if (table === 'task_blocks') return { select: taskBlocksSelect }
      if (table === 'user_events') return { select: userEventsSelect }
      if (table === 'external_events') return { select: externalEventsSelect }
      if (table === 'user_settings') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { timezone: 'America/New_York' }, error: null }) }) }) }
      return {}
    })

    mockScheduleTaskBlock.mockResolvedValue({ idempotent: false })

    const result = await planStudyBlocksForTask({
      db: { from } as any,
      userId: 'user-1',
      taskId: 'task-1',
      now: new Date('2026-03-01T10:00:00.000Z'),
    })

    expect(result.skipped).toBe(false)
    expect(result.blocks_created).toBeGreaterThan(0)
    expect(mockScheduleTaskBlock).toHaveBeenCalledTimes(result.blocks_created)
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      estimated_hours: 3,
      study_plan_metadata: expect.objectContaining({
        blocks_created: result.blocks_created,
        estimated_hours: 3,
      }),
    }))
  })

  function buildFakeDb(task: Record<string, unknown>) {
    const taskSingle = vi.fn(() => Promise.resolve({ data: task, error: null }))
    const taskEqUser = vi.fn(() => ({ single: taskSingle }))
    const taskEqId = vi.fn(() => ({ eq: taskEqUser }))
    const taskSelect = vi.fn(() => ({ eq: taskEqId }))

    const taskBlocksIn = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const taskBlocksEqUser = vi.fn(() => ({ in: taskBlocksIn }))
    const taskBlocksEqTask = vi.fn(() => ({ eq: taskBlocksEqUser }))
    const taskBlocksSelect = vi.fn(() => ({ eq: taskBlocksEqTask }))

    const userEventsLte = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const userEventsGte = vi.fn(() => ({ lte: userEventsLte }))
    const userEventsNeq = vi.fn(() => ({ gte: userEventsGte }))
    const userEventsEq = vi.fn(() => ({ neq: userEventsNeq }))
    const userEventsSelect = vi.fn(() => ({ eq: userEventsEq }))

    const externalEventsLte = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const externalEventsGte = vi.fn(() => ({ lte: externalEventsLte }))
    const externalEventsEqStale = vi.fn(() => ({ gte: externalEventsGte }))
    const externalEventsEqUser = vi.fn(() => ({ eq: externalEventsEqStale }))
    const externalEventsSelect = vi.fn(() => ({ eq: externalEventsEqUser }))

    const updateSingle = vi.fn(() => Promise.resolve({ data: task, error: null }))
    const updateEqUser = vi.fn(() => ({ select: vi.fn(() => ({ single: updateSingle })) }))
    const updateEqTask = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqTask }))

    const from = vi.fn((table: string) => {
      if (table === 'tasks') {
        if (taskSelect.mock.calls.length === 0) return { select: taskSelect }
        return { update }
      }
      if (table === 'task_blocks') return { select: taskBlocksSelect }
      if (table === 'user_events') return { select: userEventsSelect }
      if (table === 'external_events') return { select: externalEventsSelect }
      if (table === 'user_settings') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { timezone: 'America/New_York' }, error: null }) }) }) }
      return {}
    })

    return { db: { from } as any, spies: { userEventsLte, externalEventsLte } }
  }

  it('plans the COP sessions in local waking hours, not 4 AM UTC-shifted hours', async () => {
    const { db } = buildFakeDb({
      id: 'cop-task', user_id: 'user-1', title: 'COP3410 Homework session',
      due_at: '2026-09-19T20:00:00.000Z', estimated_hours: 3, status: 'ready',
    })
    mockScheduleTaskBlock.mockResolvedValue({ idempotent: false })
    const result = await planStudyBlocksForTask({ db, userId: 'user-1', taskId: 'cop-task', now: new Date('2026-09-19T03:36:39.552Z') })
    expect(result.blocks_created).toBe(2)
    const starts = mockScheduleTaskBlock.mock.calls.map(([call]) => call.input.start_time)
    expect(starts).toEqual(['2026-09-19T12:00:00.000Z', '2026-09-19T13:45:00.000Z'])
  })

  it('TC-ST-04: plans catch-up blocks for a task overdue within the grace window', async () => {
    const now = new Date('2026-03-05T10:00:00.000Z')
    const { db } = buildFakeDb({
      id: 'task-2',
      user_id: 'user-1',
      title: 'Chemistry Lab Assignment',
      due_at: '2026-03-03T23:59:00.000Z', // ~1.5 days overdue
      priority: 'high',
      estimated_hours: 2,
      status: 'ready',
    })
    mockScheduleTaskBlock.mockResolvedValue({ idempotent: false })

    const result = await planStudyBlocksForTask({
      db,
      userId: 'user-1',
      taskId: 'task-2',
      now,
    })

    expect(result.skipped).toBe(false)
    expect(result.blocks_created).toBeGreaterThan(0)
  })

  it('TC-ST-05: skips tasks overdue beyond the grace window with overdue_expired', async () => {
    const now = new Date('2026-03-20T10:00:00.000Z')
    const { db } = buildFakeDb({
      id: 'task-3',
      user_id: 'user-1',
      title: 'Old Homework',
      due_at: '2026-03-01T23:59:00.000Z', // ~19 days overdue
      priority: 'high',
      estimated_hours: 2,
      status: 'ready',
    })

    const result = await planStudyBlocksForTask({
      db,
      userId: 'user-1',
      taskId: 'task-3',
      now,
    })

    expect(result.skipped).toBe(true)
    expect(result.reason).toBe('overdue_expired')
    expect(mockScheduleTaskBlock).not.toHaveBeenCalled()
  })

  it('TC-ST-06: still rejects unparseable due dates with invalid_due_date', async () => {
    const { db } = buildFakeDb({
      id: 'task-4',
      user_id: 'user-1',
      title: 'Broken due date',
      due_at: 'not-a-date',
      priority: 'high',
      estimated_hours: 2,
      status: 'ready',
    })

    const result = await planStudyBlocksForTask({
      db,
      userId: 'user-1',
      taskId: 'task-4',
      now: new Date('2026-03-05T10:00:00.000Z'),
    })

    expect(result.skipped).toBe(true)
    expect(result.reason).toBe('invalid_due_date')
  })

  it('TC-ST-07: busy-window query extends past the due date for overdue tasks', async () => {
    const now = new Date('2026-03-05T10:00:00.000Z')
    const dueAt = '2026-03-03T23:59:00.000Z'
    const { db, spies } = buildFakeDb({
      id: 'task-5',
      user_id: 'user-1',
      title: 'Physics Homework',
      due_at: dueAt,
      priority: 'high',
      estimated_hours: 2,
      status: 'ready',
    })
    mockScheduleTaskBlock.mockResolvedValue({ idempotent: false })

    await planStudyBlocksForTask({ db, userId: 'user-1', taskId: 'task-5', now })

    // The .lte('start_time', <end>) bound must cover the catch-up window,
    // not stop at the (past) due date.
    const userEventsBound = new Date(spies.userEventsLte.mock.calls[0][1] as string)
    const externalEventsBound = new Date(spies.externalEventsLte.mock.calls[0][1] as string)
    expect(userEventsBound.getTime()).toBeGreaterThan(now.getTime())
    expect(externalEventsBound.getTime()).toBeGreaterThan(now.getTime())
  })
})

describe('upsertSourceTask cross-path dedup (via autoPlanStudyBlocksForCalendarEvent)', () => {
  function buildDedupFakeDb(opts: { duplicateRow?: any; createdRow?: any }) {
    const ops: Array<{ table: string; op: string; payload?: any }> = []

    const from = (table: string) => {
      let op = 'select'
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        in: vi.fn(() => builder),
        gte: vi.fn(() => builder),
        lt: vi.fn(() => builder),
        lte: vi.fn(() => builder),
        neq: vi.fn(() => builder),
        not: vi.fn(() => builder),
        insert: vi.fn((payload: any) => {
          op = 'insert'
          ops.push({ table, op, payload })
          return builder
        }),
        update: vi.fn((payload: any) => {
          op = 'update'
          ops.push({ table, op, payload })
          return builder
        }),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
        single: vi.fn(() =>
          Promise.resolve({
            data: op === 'insert' ? opts.createdRow ?? null : opts.duplicateRow ?? opts.createdRow ?? null,
            error: null,
          }),
        ),
        then: (resolve: any) => {
          if (table === 'tasks') {
            return Promise.resolve({
              data: opts.duplicateRow ? [opts.duplicateRow] : [],
              error: null,
            }).then(resolve)
          }
          if (table === 'task_blocks') {
            // existing blocks → planStudyBlocksForTask exits early with already_scheduled
            return Promise.resolve({ data: [{ id: 'block-1' }], error: null }).then(resolve)
          }
          return Promise.resolve({ data: [], error: null }).then(resolve)
        },
      }
      return builder
    }

    return { db: { from } as any, ops }
  }

  it('TC-ST-08: reuses an active same-day task with the same title instead of inserting a twin', async () => {
    const dueAt = '2026-07-15T20:00:00.000Z'
    const duplicateRow = {
      id: 'dup-task',
      user_id: 'user-1',
      title: 'Section 3.3 Homework [STA2023]',
      due_at: dueAt,
      status: 'ready',
      estimated_hours: 2,
    }
    const { db, ops } = buildDedupFakeDb({ duplicateRow })

    const { autoPlanStudyBlocksForCalendarEvent } = await import('./studyTriggers')
    const result = await autoPlanStudyBlocksForCalendarEvent({
      db,
      userId: 'user-1',
      eventId: 'evt-ics-1',
      title: 'Section 3.3   Homework [STA2023]',
      startTime: dueAt,
      now: new Date('2026-07-11T12:00:00.000Z'),
    })

    expect(ops.filter((o) => o.table === 'tasks' && o.op === 'insert')).toHaveLength(0)
    expect(result.task.id).toBe('dup-task')
    expect(result.reason).toBe('already_scheduled')
  })

  it('TC-ST-09: inserts normally when no same-day duplicate exists', async () => {
    const dueAt = '2026-07-15T20:00:00.000Z'
    const createdRow = {
      id: 'new-task',
      user_id: 'user-1',
      title: 'Quiz 3 (Sec. 5)',
      due_at: dueAt,
      status: 'ready',
      estimated_hours: 2,
    }
    const { db, ops } = buildDedupFakeDb({ createdRow })
    mockScheduleTaskBlock.mockResolvedValue({ idempotent: false })

    const { autoPlanStudyBlocksForCalendarEvent } = await import('./studyTriggers')
    await autoPlanStudyBlocksForCalendarEvent({
      db,
      userId: 'user-1',
      eventId: 'evt-ics-2',
      title: 'Quiz 3 (Sec. 5)',
      startTime: dueAt,
      now: new Date('2026-07-11T12:00:00.000Z'),
    })

    expect(ops.filter((o) => o.table === 'tasks' && o.op === 'insert')).toHaveLength(1)
  })
})
