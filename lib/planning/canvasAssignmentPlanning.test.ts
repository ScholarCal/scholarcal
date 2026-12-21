import { describe, expect, it, vi } from 'vitest'
import {
  estimateCanvasAssignmentEffort,
  syncCanvasAssignmentTask,
} from './canvasAssignmentPlanning'

function assignment(overrides: Record<string, unknown> = {}) {
  return {
    externalEventId: 'assignment_42',
    title: 'Module homework',
    description: 'Complete the assigned problems.',
    endTime: '2026-08-01T21:00:00.000Z',
    sourceMetadata: {
      assignment_id: 42,
      course_id: 7,
      points_possible: 50,
      submission_types: ['online_upload'],
    },
    ...overrides,
  }
}

function createProjectionDb(options: {
  existing?: Record<string, unknown> | null
  sameDayTasks?: Record<string, unknown>[]
  exactLookupResults?: Array<Record<string, unknown> | null>
  insertError?: { code?: string; message: string } | null
}) {
  const operations: Array<{ table: string; operation: string; payload?: Record<string, unknown> }> = []
  const created = {
    id: 'task-created',
    user_id: 'user-1',
    source_type: 'canvas_assignment',
    source_ref: 'assignment_42',
    status: 'ready',
  }
  let exactLookupIndex = 0

  const from = vi.fn((table: string) => {
    let operation = 'select'
    const builder: any = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      gte: vi.fn(() => builder),
      lt: vi.fn(() => builder),
      insert: vi.fn((payload: Record<string, unknown>) => {
        operation = 'insert'
        operations.push({ table, operation, payload })
        return builder
      }),
      update: vi.fn((payload: Record<string, unknown>) => {
        operation = 'update'
        operations.push({ table, operation, payload })
        return builder
      }),
      maybeSingle: vi.fn(async () => ({
        data: options.exactLookupResults
          ? options.exactLookupResults[exactLookupIndex++] ?? null
          : options.existing ?? null,
        error: null,
      })),
      single: vi.fn(async () => operation === 'insert' && options.insertError
        ? { data: null, error: options.insertError }
        : {
            data: operation === 'update'
              ? { ...options.existing, ...operations.at(-1)?.payload }
              : { ...created, ...operations.at(-1)?.payload },
            error: null,
          }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: options.sameDayTasks ?? [], error: null }).then(resolve),
    }
    return builder
  })

  return { db: { from }, from, operations }
}

describe('Canvas assignment planning projection', () => {
  it('ACC-PLN-003: derives bounded, explainable defaults from title and Canvas metadata', () => {
    expect(estimateCanvasAssignmentEffort({
      title: 'Biology final exam',
      sourceMetadata: { points_possible: 20 },
    })).toMatchObject({ hours: 6, basis: 'title' })

    expect(estimateCanvasAssignmentEffort({
      title: 'Module checkpoint',
      sourceMetadata: { points_possible: 25 },
    })).toMatchObject({ hours: 1.5, basis: 'points_possible' })

    expect(estimateCanvasAssignmentEffort({
      title: 'Module checkpoint',
      sourceMetadata: { submission_types: ['online_quiz'] },
    })).toMatchObject({ hours: 2, basis: 'submission_type' })

    expect(estimateCanvasAssignmentEffort({
      title: 'Module checkpoint',
      sourceMetadata: {},
    })).toMatchObject({ hours: 3, basis: 'default' })
  })

  it('ACC-PLN-003: inserts one source-keyed task without creating calendar or task-block rows', async () => {
    const { db, from, operations } = createProjectionDb({})

    const result = await syncCanvasAssignmentTask({
      db: db as never,
      userId: 'user-1',
      normalizedEvent: assignment(),
      externalEventId: 'external-row-42',
    })

    expect(result.task.id).toBe('task-created')
    expect(operations).toContainEqual(expect.objectContaining({
      table: 'tasks',
      operation: 'insert',
      payload: expect.objectContaining({
        user_id: 'user-1',
        source_type: 'canvas_assignment',
        source_ref: 'assignment_42',
        due_at: '2026-08-01T21:00:00.000Z',
        status: 'ready',
      }),
    }))
    expect(result.estimate).toMatchObject({ hours: 2, basis: 'points_possible' })
    expect(from.mock.calls.map(([table]) => table)).not.toContain('user_events')
    expect(from.mock.calls.map(([table]) => table)).not.toContain('task_blocks')
  })

  it('ACC-PLN-003: updates source fields while preserving completion and an owner-edited estimate', async () => {
    const existing = {
      id: 'task-existing',
      user_id: 'user-1',
      source_type: 'canvas_assignment',
      source_ref: 'assignment_42',
      title: 'Old title',
      due_at: '2026-07-30T21:00:00.000Z',
      status: 'completed',
      estimated_hours: 5,
      study_plan_metadata: {
        canvas_estimate: { hours: 2, basis: 'points_possible', version: 1 },
      },
    }
    const { db, operations } = createProjectionDb({ existing })

    const result = await syncCanvasAssignmentTask({
      db: db as never,
      userId: 'user-1',
      normalizedEvent: assignment({
        title: 'Updated module homework',
        endTime: '2026-08-03T21:00:00.000Z',
        sourceMetadata: { points_possible: 100 },
      }),
    })

    expect(operations).toContainEqual(expect.objectContaining({
      table: 'tasks',
      operation: 'update',
      payload: expect.objectContaining({
        title: 'Updated module homework',
        due_at: '2026-08-03T21:00:00.000Z',
        status: 'completed',
        estimated_hours: 5,
      }),
    }))
    expect(result.ownerEstimatePreserved).toBe(true)
  })

  it('ACC-PLN-003: replaces a null estimate with the deterministic Canvas default', async () => {
    const existing = {
      id: 'task-existing',
      user_id: 'user-1',
      source_type: 'canvas_assignment',
      source_ref: 'assignment_42',
      title: 'Module checkpoint',
      due_at: '2026-07-30T21:00:00.000Z',
      status: 'ready',
      estimated_hours: null,
      study_plan_metadata: {},
    }
    const { db, operations } = createProjectionDb({ existing })

    const result = await syncCanvasAssignmentTask({
      db: db as never,
      userId: 'user-1',
      normalizedEvent: assignment({ title: 'Module checkpoint' }),
    })

    expect(operations).toContainEqual(expect.objectContaining({
      table: 'tasks',
      operation: 'update',
      payload: expect.objectContaining({ estimated_hours: 2 }),
    }))
    expect(result.ownerEstimatePreserved).toBe(false)
  })

  it('ACC-PLN-003: treats a concurrent unique-key insert as an idempotent retry', async () => {
    const racedTask = {
      id: 'task-from-racing-sync',
      user_id: 'user-1',
      source_type: 'canvas_assignment',
      source_ref: 'assignment_42',
      status: 'ready',
      estimated_hours: 2,
    }
    const { db } = createProjectionDb({
      exactLookupResults: [null, racedTask],
      insertError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint',
      },
    })

    const result = await syncCanvasAssignmentTask({
      db: db as never,
      userId: 'user-1',
      normalizedEvent: assignment({ title: 'Module checkpoint' }),
    })

    expect(result.task).toEqual(racedTask)
    expect(result.created).toBe(false)
    expect(result.idempotent).toBe(true)
  })
})
