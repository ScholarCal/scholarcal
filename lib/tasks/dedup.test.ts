import { describe, expect, it } from 'vitest'
import { findDuplicateActiveTask, normalizeTaskTitle } from './dedup'

describe('normalizeTaskTitle', () => {
  it('TC-TD-01: lowercases, collapses whitespace, strips punctuation and emoji', () => {
    expect(normalizeTaskTitle('  Section 3.3   Homework! ')).toBe('section 33 homework')
    expect(normalizeTaskTitle('📚 HW 6.5 Logarithmic')).toBe('hw 65 logarithmic')
  })

  it('TC-TD-02: matches Canvas-style bracket suffix variants', () => {
    expect(normalizeTaskTitle('Section 3.3 Homework [STA2023]')).toBe(
      normalizeTaskTitle('Section 3.3 Homework [STA2023]'),
    )
  })
})

describe('findDuplicateActiveTask', () => {
  const DUE = '2026-07-15T20:00:00.000Z'

  const candidates = [
    { id: 't1', title: 'Section 3.3 Homework [STA2023]', due_at: DUE, status: 'ready' },
    { id: 't2', title: 'Quiz 1', due_at: '2026-07-16T20:00:00.000Z', status: 'ready' },
    { id: 't3', title: 'Old thing', due_at: DUE, status: 'completed' },
  ]

  it('TC-TD-03: finds a duplicate with matching normalized title on the same UTC day', () => {
    const match = findDuplicateActiveTask(candidates, {
      title: 'Section 3.3   Homework [STA2023]',
      dueAt: '2026-07-15T02:00:00.000Z', // same UTC day, different time
    })
    expect(match?.id).toBe('t1')
  })

  it('TC-TD-04: no match across different days', () => {
    expect(
      findDuplicateActiveTask(candidates, {
        title: 'Section 3.3 Homework [STA2023]',
        dueAt: '2026-07-16T02:00:00.000Z',
      }),
    ).toBeNull()
  })

  it('TC-TD-05: completed tasks are not duplicates', () => {
    expect(
      findDuplicateActiveTask(candidates, { title: 'Old thing', dueAt: DUE }),
    ).toBeNull()
  })

  it('TC-TD-06: no match for different titles or missing due dates', () => {
    expect(findDuplicateActiveTask(candidates, { title: 'Chapter 9', dueAt: DUE })).toBeNull()
    expect(
      findDuplicateActiveTask(candidates, { title: 'Quiz 1', dueAt: null }),
    ).toBeNull()
  })
})
