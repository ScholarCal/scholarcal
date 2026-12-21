import { describe, expect, it } from 'vitest'
import {
  assignSubjectsToStudyBlocks,
  buildStudyBlocksClarificationMessage,
  inferStudyBlocksIntentFromMessage,
  resolveStudyBlocksIntentFromContract,
  resolveStudyBlocksIntentFromClarification,
  subjectsFromTasks,
} from './studyBlocks'

describe('studyBlocks helpers', () => {
  it('infers a later-today study blocks intent from a natural language request', () => {
    const intent = inferStudyBlocksIntentFromMessage(
      'schedule two study blocks for later today, i need to do math homework and computer logic design lab',
    )

    expect(intent).toEqual({
      action: 'study_blocks',
      block_count: 2,
      subjects: ['math homework', 'computer logic design lab'],
      duration_minutes: null,
      time_window: 'later_today',
    })
  })

  it('extracts duration when included in the request', () => {
    const intent = inferStudyBlocksIntentFromMessage(
      'schedule 2 study blocks for later today for math homework and computer logic design lab, 45 minutes each',
    )

    expect(intent?.duration_minutes).toBe(45)
  })

  it('infers a task-backed study blocks intent when subjects are omitted', () => {
    const intent = inferStudyBlocksIntentFromMessage('schedule two study blocks later today')

    expect(intent).toEqual({
      action: 'study_blocks',
      block_count: 2,
      subjects: [],
      duration_minutes: null,
      time_window: 'later_today',
    })
  })

  it('builds a task-specific clarification message when duration is missing', () => {
    const message = buildStudyBlocksClarificationMessage(
      ['math homework', 'computer logic design lab'],
      2,
    )

    expect(message).toBe(
      'How long should each of the 2 study blocks be for math homework and computer logic design lab?',
    )
  })

  it('resolves a duration-only follow-up reply from clarification history', () => {
    const intent = resolveStudyBlocksIntentFromClarification('60 minutes each', [
      {
        role: 'user',
        content: 'schedule two study blocks for later today, i need to do math homework and computer logic design lab',
      },
      {
        role: 'assistant',
        content: 'How long should each of the 2 study blocks be for math homework and computer logic design lab?',
      },
    ])

    expect(intent).toEqual({
      action: 'study_blocks',
      block_count: 2,
      subjects: ['math homework', 'computer logic design lab'],
      duration_minutes: 60,
      time_window: 'later_today',
    })
  })

  it('resolves a duration-only follow-up reply from a pending contract payload', () => {
    const intent = resolveStudyBlocksIntentFromContract('45 minutes each', {
      action: 'study_blocks',
      block_count: 2,
      subjects: ['math homework', 'computer logic design lab'],
      duration_minutes: null,
      time_window: 'later_today',
    })

    expect(intent).toEqual({
      action: 'study_blocks',
      block_count: 2,
      subjects: ['math homework', 'computer logic design lab'],
      duration_minutes: 45,
      time_window: 'later_today',
    })
  })

  it('assigns requested subjects to proposed study blocks', () => {
    const blocks = assignSubjectsToStudyBlocks(
      [
        {
          title: 'Study block 1 of 2',
          start_time_iso: '2026-03-16T18:00:00.000Z',
          end_time_iso: '2026-03-16T19:00:00.000Z',
          description: 'placeholder',
        },
        {
          title: 'Study block 2 of 2',
          start_time_iso: '2026-03-16T19:30:00.000Z',
          end_time_iso: '2026-03-16T20:30:00.000Z',
          description: 'placeholder',
        },
      ],
      ['math homework', 'computer logic design lab'],
      60,
    )

    expect(blocks[0]?.title).toBe('Study: math homework')
    expect(blocks[1]?.title).toBe('Study: computer logic design lab')
    expect(blocks[0]?.description).toContain('math homework')
    expect(blocks[1]?.description).toContain('computer logic design lab')
  })
})

describe('subjectsFromTasks', () => {
  const NOW = new Date('2026-03-05T10:00:00Z')
  const DAY_MS = 24 * 60 * 60 * 1000

  const baseTask = (id: string, dueOffsetDays: number, overrides: Record<string, unknown> = {}) => ({
    id,
    title: `Task ${id}`,
    due_at: new Date(NOW.getTime() + dueOffsetDays * DAY_MS).toISOString(),
    status: 'ready',
    ...overrides,
  })

  it('TC-SB-10: returns empty for no tasks', () => {
    expect(subjectsFromTasks([], 3, NOW)).toEqual([])
  })

  it('TC-SB-11: ranks overdue tasks first, then nearest due', () => {
    const subjects = subjectsFromTasks(
      [
        baseTask('far', 5, { title: 'Far homework' }),
        baseTask('late', -1, { title: 'Overdue lab' }),
        baseTask('near', 1, { title: 'Near essay' }),
      ],
      3,
      NOW,
    )
    expect(subjects).toEqual(['Overdue lab', 'Near essay', 'Far homework'])
  })

  it('TC-SB-12: respects the limit', () => {
    const subjects = subjectsFromTasks(
      [baseTask('a', 1), baseTask('b', 2), baseTask('c', 3)],
      2,
      NOW,
    )
    expect(subjects).toHaveLength(2)
  })

  it('TC-SB-13: skips closed tasks and tasks without a due date', () => {
    const subjects = subjectsFromTasks(
      [
        baseTask('done', 1, { status: 'completed', title: 'Done already' }),
        baseTask('nodue', 1, { due_at: null, title: 'No due date' }),
        baseTask('open', 2, { title: 'Open one' }),
      ],
      5,
      NOW,
    )
    expect(subjects).toEqual(['Open one'])
  })
})

describe('inferStudyBlocksIntentFromMessage without subjects', () => {
  it('TC-SB-14: infers an intent with empty subjects when none are named', () => {
    const intent = inferStudyBlocksIntentFromMessage('schedule 2 study blocks tonight')
    expect(intent).not.toBeNull()
    expect(intent?.block_count).toBe(2)
    expect(intent?.subjects).toEqual([])
  })
})
