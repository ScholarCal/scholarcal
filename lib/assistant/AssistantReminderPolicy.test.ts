import { describe, expect, it } from 'vitest'
import { parseScheduleIntent } from '@/lib/scheduling/validate'
import { AssistantReminderPolicy } from './AssistantReminderPolicy'

const event = (changes: Record<string, unknown>) => {
  const intent = parseScheduleIntent({ action: 'create', event: {
    title: 'hi KK', date: '2026-09-18', start_time: '13:30', end_time: '13:35', ...changes,
  } })
  if (intent.action !== 'create') throw new Error('Expected create')
  return intent.event
}

describe('assistant reminder policy', () => {
  const policy = new AssistantReminderPolicy()
  it('delegates an omitted reminder to account defaults', () => {
    expect(policy.resolve(event({}), 'America/New_York')).toBeUndefined()
  })
  it('supports a reminder when the event starts', () => {
    expect(policy.resolve(event({ reminder_mode: 'custom', reminder_minutes: [0] }), 'America/New_York'))
      .toEqual([{ offset_minutes: 0 }])
  })
  it('honors an explicit opt-out', () => {
    expect(policy.resolve(event({ reminder_mode: 'none' }), 'America/New_York')).toEqual([])
  })
})
