import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authenticateRequestMock, generateAssignmentSuggestionsMock } = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  generateAssignmentSuggestionsMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticateRequestMock }))
vi.mock('@/lib/study/assignmentSuggestions', () => ({
  generateAssignmentSuggestions: generateAssignmentSuggestionsMock,
}))

import { GET } from './route'

function query(rows: unknown[]) {
  const calls: Array<[string, ...unknown[]]> = []
  const builder: any = {
    select: vi.fn((...args: unknown[]) => {
      calls.push(['select', ...args])
      return builder
    }),
    eq: vi.fn((...args: unknown[]) => {
      calls.push(['eq', ...args])
      return builder
    }),
    in: vi.fn((...args: unknown[]) => {
      calls.push(['in', ...args])
      return builder
    }),
    gte: vi.fn((...args: unknown[]) => {
      calls.push(['gte', ...args])
      return builder
    }),
    lte: vi.fn((...args: unknown[]) => {
      calls.push(['lte', ...args])
      return builder
    }),
    maybeSingle: vi.fn(async () => ({ data: rows[0] ?? null, error: null })),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return { builder, calls }
}

describe('GET /api/study/assignment-proposals', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-25T14:00:00.000Z'))
  })

  it('ACC-PLN-003: requires authentication', async () => {
    authenticateRequestMock.mockResolvedValue(null)

    const response = await GET(new Request('http://localhost/api/study/assignment-proposals'))

    expect(response.status).toBe(401)
  })

  it('ACC-PLN-003: returns owner-scoped confirmable blocks with visible estimate assumptions', async () => {
    const tasks = [{
      id: 'task-1',
      title: 'Biology lab',
      due_at: '2026-07-27T22:00:00.000Z',
      estimated_hours: 2.5,
      status: 'ready',
      notes: null,
      priority: 'medium',
      source_type: 'canvas_assignment',
      study_plan_metadata: {
        canvas_estimate: {
          hours: 2.5,
          basis: 'points_possible',
          rationale: 'Canvas lists 40 possible points.',
        },
      },
    }]
    const taskQuery = query(tasks)
    const userEventQuery = query([{ start_time: '2026-07-25T15:00:00.000Z', end_time: '2026-07-25T16:00:00.000Z' }])
    const externalEventQuery = query([])
    const settingsQuery = query([{ timezone: 'America/Jamaica' }])
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'tasks') return taskQuery.builder
        if (table === 'user_events') return userEventQuery.builder
        if (table === 'external_events') return externalEventQuery.builder
        if (table === 'user_settings') return settingsQuery.builder
        throw new Error(`Unexpected table ${table}`)
      }),
    }
    authenticateRequestMock.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'cookie',
    })
    generateAssignmentSuggestionsMock.mockReturnValue([{
      task_id: 'task-1',
      task_title: 'Biology lab',
      due_at: '2026-07-27T22:00:00.000Z',
      urgency: 'due_soon',
      start_time: '2026-07-25T17:00:00.000Z',
      end_time: '2026-07-25T18:30:00.000Z',
      reason: 'Biology lab is due soon',
    }])

    const response = await GET(new Request('http://localhost/api/study/assignment-proposals'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.stage).toBe('proposed_multi')
    expect(body.blocks).toEqual([
      expect.objectContaining({
        task_id: 'task-1',
        title: 'Study: Biology lab',
        start_time_iso: '2026-07-25T17:00:00.000Z',
        end_time_iso: '2026-07-25T18:30:00.000Z',
        estimated_hours: 2.5,
        estimate_assumption: expect.stringContaining('Canvas lists 40 possible points'),
      }),
    ])
    expect(body.assistant_message).toContain('Nothing has been added')
    expect(taskQuery.calls).toContainEqual(['eq', 'user_id', 'user-1'])
    expect(taskQuery.calls).toContainEqual(['eq', 'source_type', 'canvas_assignment'])
    expect(userEventQuery.calls).toContainEqual(['eq', 'user_id', 'user-1'])
    expect(externalEventQuery.calls).toContainEqual(['eq', 'user_id', 'user-1'])
    expect(generateAssignmentSuggestionsMock).toHaveBeenCalledWith(
      tasks,
      expect.arrayContaining([
        expect.objectContaining({ start_time: '2026-07-25T15:00:00.000Z' }),
      ]),
      expect.objectContaining({ maxBlocks: 5, timezoneOffsetMinutes: 300 }),
      new Date('2026-07-25T14:00:00.000Z'),
    )
  })
})
