import { describe, expect, it } from 'vitest'
import { generateAssignmentSuggestions, type AssignmentTask } from './assignmentSuggestions'

const NOW = new Date('2026-03-05T10:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

function task(overrides: Partial<AssignmentTask> & { id: string }): AssignmentTask {
  return {
    title: `Task ${overrides.id}`,
    due_at: new Date(NOW.getTime() + 2 * DAY_MS).toISOString(),
    estimated_hours: 2,
    status: 'ready',
    ...overrides,
  }
}

describe('generateAssignmentSuggestions', () => {
  it('TC-AS-01: returns empty for no tasks', () => {
    expect(generateAssignmentSuggestions([], [], {}, NOW)).toEqual([])
  })

  it('TC-AS-02: proposes blocks for a single due-soon assignment', () => {
    const blocks = generateAssignmentSuggestions(
      [task({ id: 't1', title: 'Chem problem set', estimated_hours: 2 })],
      [],
      {},
      NOW,
    )
    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      expect(block.task_id).toBe('t1')
      expect(block.task_title).toBe('Chem problem set')
      expect(new Date(block.start_time).getTime()).toBeGreaterThan(NOW.getTime())
    }
  })

  it('TC-AS-03: overdue tasks are scheduled before future-due tasks', () => {
    const overdue = task({
      id: 'overdue',
      due_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
      estimated_hours: 1,
    })
    const future = task({
      id: 'future',
      due_at: new Date(NOW.getTime() + 3 * DAY_MS).toISOString(),
      estimated_hours: 1,
    })
    const blocks = generateAssignmentSuggestions([future, overdue], [], {}, NOW)

    const firstOverdueIdx = blocks.findIndex((b) => b.task_id === 'overdue')
    const firstFutureIdx = blocks.findIndex((b) => b.task_id === 'future')
    expect(firstOverdueIdx).toBeGreaterThanOrEqual(0)
    expect(firstFutureIdx).toBeGreaterThanOrEqual(0)
    expect(firstOverdueIdx).toBeLessThan(firstFutureIdx)
  })

  it('TC-AS-04: nearer due dates rank before farther ones', () => {
    const near = task({ id: 'near', due_at: new Date(NOW.getTime() + DAY_MS).toISOString(), estimated_hours: 1 })
    const far = task({ id: 'far', due_at: new Date(NOW.getTime() + 5 * DAY_MS).toISOString(), estimated_hours: 1 })
    const blocks = generateAssignmentSuggestions([far, near], [], {}, NOW)

    expect(blocks.findIndex((b) => b.task_id === 'near')).toBeLessThan(
      blocks.findIndex((b) => b.task_id === 'far'),
    )
  })

  it('TC-AS-05: blocks never overlap calendar events or each other', () => {
    const events = [
      {
        start_time: '2026-03-05T12:00:00Z',
        end_time: '2026-03-05T18:00:00Z',
      },
    ]
    const blocks = generateAssignmentSuggestions(
      [
        task({ id: 'a', estimated_hours: 2 }),
        task({ id: 'b', estimated_hours: 2 }),
      ],
      events,
      {},
      NOW,
    )

    expect(blocks.length).toBeGreaterThan(1)
    const all = [
      ...events.map((e) => ({ start: e.start_time, end: e.end_time })),
      ...blocks.map((b) => ({ start: b.start_time, end: b.end_time })),
    ]
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const overlaps =
          new Date(all[i].start) < new Date(all[j].end) &&
          new Date(all[i].end) > new Date(all[j].start)
        expect(overlaps).toBe(false)
      }
    }
  })

  it('TC-AS-06: respects maxBlocks cap', () => {
    const tasks = ['a', 'b', 'c', 'd'].map((id) => task({ id, estimated_hours: 3 }))
    const blocks = generateAssignmentSuggestions(tasks, [], { maxBlocks: 3 }, NOW)
    expect(blocks.length).toBeLessThanOrEqual(3)
  })

  it('TC-AS-07: excludes completed and cancelled tasks', () => {
    const blocks = generateAssignmentSuggestions(
      [
        task({ id: 'done', status: 'completed' }),
        task({ id: 'gone', status: 'cancelled' }),
        task({ id: 'open', status: 'ready' }),
      ],
      [],
      {},
      NOW,
    )
    expect(blocks.every((b) => b.task_id === 'open')).toBe(true)
    expect(blocks.length).toBeGreaterThan(0)
  })

  it('TC-AS-08: falls back to estimateStudyHours when estimated_hours is missing', () => {
    const blocks = generateAssignmentSuggestions(
      [task({ id: 'exam', title: 'Biology Final Exam', estimated_hours: null })],
      [],
      {},
      NOW,
    )
    // estimateStudyHours gives finals 6h → more than one 90-min block
    expect(blocks.length).toBeGreaterThan(1)
  })

  it('TC-AS-09: labels urgency (overdue / due_soon / upcoming)', () => {
    const blocks = generateAssignmentSuggestions(
      [
        task({ id: 'late', due_at: new Date(NOW.getTime() - DAY_MS).toISOString(), estimated_hours: 1 }),
        task({ id: 'soon', due_at: new Date(NOW.getTime() + DAY_MS).toISOString(), estimated_hours: 1 }),
        task({ id: 'later', due_at: new Date(NOW.getTime() + 6 * DAY_MS).toISOString(), estimated_hours: 1 }),
      ],
      [],
      {},
      NOW,
    )
    expect(blocks.find((b) => b.task_id === 'late')?.urgency).toBe('overdue')
    expect(blocks.find((b) => b.task_id === 'soon')?.urgency).toBe('due_soon')
    expect(blocks.find((b) => b.task_id === 'later')?.urgency).toBe('upcoming')
  })

  it('TC-AS-10: skips tasks without a parseable due date', () => {
    const blocks = generateAssignmentSuggestions(
      [task({ id: 'broken', due_at: null }), task({ id: 'ok' })],
      [],
      {},
      NOW,
    )
    expect(blocks.every((b) => b.task_id === 'ok')).toBe(true)
  })
})
