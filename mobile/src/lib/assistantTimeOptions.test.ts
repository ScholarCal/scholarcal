import { describe, expect, it } from 'vitest'
import { readTimeOptions, showsTimeOptions } from './assistantTimeOptions'

describe('assistant time options on the phone (AST-009)', () => {
  it('reads the labels the server offered', () => {
    expect(readTimeOptions({
      stage: 'clarification',
      time_options: [
        { start: '2026-11-23T22:00:00.000Z', end: '2026-11-23T23:00:00.000Z', label: 'Today 5:00 PM' },
        { label: 'Today 6:30 PM' },
        { label: 'Today 8:00 PM' },
      ],
    })).toEqual([{ label: 'Today 5:00 PM' }, { label: 'Today 6:30 PM' }, { label: 'Today 8:00 PM' }])
  })

  it('ignores malformed, duplicate and extra entries, and other stages', () => {
    expect(readTimeOptions({
      stage: 'clarification',
      time_options: [null, { label: '' }, { label: 'A' }, { label: 'A' }, { label: 'B' }, { label: 'C' }, { label: 'D' }],
    })).toEqual([{ label: 'A' }, { label: 'B' }, { label: 'C' }])
    expect(readTimeOptions({ stage: 'confirmed', time_options: [{ label: 'A' }] })).toEqual([])
    expect(readTimeOptions({ stage: 'clarification' })).toEqual([])
  })

  it('shows buttons on the newest message only', () => {
    const messages = [{ id: 'a' }, { id: 'b' }]
    expect(showsTimeOptions(messages, 'b')).toBe(true)
    expect(showsTimeOptions(messages, 'a')).toBe(false)
    expect(showsTimeOptions([], 'a')).toBe(false)
  })
})
