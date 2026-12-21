import { describe, expect, it } from 'vitest'
import {
  actionItemDetail,
  actionItemText,
  isActionItemDone,
  visibleActionItems,
} from './meetingActionItems'

// Shaped like the rows actually in meeting_action_items.
const REAL = {
  id: 'a1',
  task: 'Complete Assignment 2 by submitting the modified source code and a PDF.',
  deliverable: 'One source-code file and one PDF showing labeled modifications.',
  owner_name: null,
  due_at: null,
  status: 'open',
}

describe('actionItemText', () => {
  it('TC-ACTION-1: reads task, the column that exists', () => {
    // The phone asked for `description` and `title`. Neither is on that table,
    // so every item resolved to an empty string and rendered as nothing.
    expect(actionItemText(REAL)).toBe(REAL.task)
  })

  it('TC-ACTION-2: falls back to deliverable when there is no task', () => {
    expect(actionItemText({ task: null, deliverable: 'A matplotlib graph.' }))
      .toBe('A matplotlib graph.')
  })

  it('TC-ACTION-3: does not show both, which would read as a duplicate', () => {
    // They describe the same commitment; concatenating makes every item
    // say itself twice.
    expect(actionItemText(REAL)).not.toContain('One source-code file')
  })

  it('TC-ACTION-4: whitespace-only is nothing', () => {
    expect(actionItemText({ task: '   ', deliverable: null })).toBe('')
    expect(actionItemText({})).toBe('')
  })
})

describe('visibleActionItems', () => {
  it('TC-ACTION-5: an empty list means the heading must not draw', () => {
    // The original bug exactly: the section was gated on row count while the
    // rows themselves rendered nothing, leaving a heading over emptiness.
    expect(visibleActionItems([{ task: null, deliverable: null }])).toEqual([])
  })

  it('TC-ACTION-6: keeps the ones that say something, drops the ones that do not', () => {
    const items = [REAL, { task: '  ' }, { deliverable: 'Read chapter 4.' }]
    expect(visibleActionItems(items).map(actionItemText))
      .toEqual([REAL.task, 'Read chapter 4.'])
  })

  it('TC-ACTION-7: a missing or malformed list is not a crash', () => {
    expect(visibleActionItems(null)).toEqual([])
    expect(visibleActionItems(undefined)).toEqual([])
    expect(visibleActionItems({} as never)).toEqual([])
  })
})

describe('actionItemDetail', () => {
  const stubDate = () => '12 Oct'

  it('TC-ACTION-8: nothing to add is null, not an empty ornament', () => {
    // Both fields are usually absent, so returning "" would leave separators
    // around nothing under every single item.
    expect(actionItemDetail(REAL, stubDate)).toBeNull()
  })

  it('TC-ACTION-9: names an owner and a due date when the meeting gave them', () => {
    expect(actionItemDetail({ owner_name: 'Sam', due_at: '2026-10-12T00:00:00Z' }, stubDate))
      .toBe('Sam · due 12 Oct')
    expect(actionItemDetail({ owner_name: 'Sam' }, stubDate)).toBe('Sam')
    expect(actionItemDetail({ due_at: '2026-10-12T00:00:00Z' }, stubDate)).toBe('due 12 Oct')
  })

  it('TC-ACTION-10: an unparseable date is dropped rather than shown raw', () => {
    expect(actionItemDetail({ owner_name: 'Sam', due_at: 'not-a-date' })).toBe('Sam')
    expect(actionItemDetail({ due_at: 'not-a-date' })).toBeNull()
  })
})

describe('isActionItemDone', () => {
  it('TC-ACTION-11: recognises the finished states', () => {
    expect(isActionItemDone({ status: 'done' })).toBe(true)
    expect(isActionItemDone({ status: 'Completed' })).toBe(true)
    expect(isActionItemDone({ status: 'open' })).toBe(false)
    expect(isActionItemDone({})).toBe(false)
  })
})
