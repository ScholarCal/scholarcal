import { describe, expect, it } from 'vitest'
import { AssistantEventCreationPolicy } from './AssistantEventCreationPolicy'
import { parseScheduleIntent, validateIntentTimes } from '@/lib/scheduling/validate'

const now = new Date('2026-09-18T17:20:30.000Z') // 1:20 PM New York
const policy = new AssistantEventCreationPolicy(now, 'America/New_York')

describe('assistant event creation policy', () => {
  it('completes a right-now request with an hour and saved reminder defaults', () => {
    const completed = policy.complete({ action: 'ask_clarification', partial_event: {
      title: 'hi KK', date: '2026-09-18',
    } }, 'Schedule hi KK on my Family Calendar today right now')
    const intent = parseScheduleIntent(completed)
    expect(intent.action).toBe('create')
    if (intent.action !== 'create') return
    expect(intent.event.start_time).toBe('13:21')
    expect(intent.event.end_time).toBe('14:21')
    expect(intent.event.reminder_mode).toBe('default')
  })

  it('recovers a named event even when the model returns no partial fields', () => {
    const completed = policy.complete({ action: 'ask_clarification', missing_fields: ['end_time'] },
      'Schedule an event called hi KK on my Family Calendar for today at right now')
    const intent = parseScheduleIntent(completed)
    expect(intent.action).toBe('create')
    if (intent.action === 'create') expect(intent.event.end_time).toBe('14:21')
  })

  it('rolls a right-now event into the next local day at 11:59:30 PM', () => {
    const midnightPolicy = new AssistantEventCreationPolicy(
      new Date('2026-09-19T03:59:30.000Z'), 'America/New_York',
    )
    const intent = parseScheduleIntent(midnightPolicy.complete({ action: 'ask_clarification' },
      'Schedule an event called midnight note today right now'))
    if (intent.action !== 'create') throw new Error('Expected create')
    expect(intent.event.date).toBe('2026-09-19')
    expect(intent.event.start_time).toBe('00:00')
    expect(intent.event.end_time).toBe('01:00')
  })

  it('keeps the complete follow-up: five minutes, 1:30 PM, reminder at start', () => {
    const history = [
      { role: 'user' as const, content: 'Schedule hi KK on my Family Calendar today right now' },
      { role: 'assistant' as const, content: 'How long should it last?' },
      { role: 'user' as const, content: '5 minutes' },
      { role: 'assistant' as const, content: 'What time is it now?' },
      { role: 'user' as const, content: 'put it 1:30, put a reminder' },
      { role: 'assistant' as const, content: 'AM or PM?' },
    ]
    const completed = policy.complete({ action: 'create', event: {
      title: 'hi KK', date: '2026-09-18', start_time: '01:30',
    } }, 'PM, remind me when it starts', history)
    const intent = parseScheduleIntent(completed)
    expect(intent.action).toBe('create')
    if (intent.action !== 'create') return
    expect(intent.event.start_time).toBe('13:30')
    expect(intent.event.end_time).toBe('13:35')
    expect(intent.event.reminder_minutes).toEqual([0])
    expect(validateIntentTimes(intent, 'America/New_York').end.getTime()
      - validateIntentTimes(intent, 'America/New_York').start.getTime()).toBe(5 * 60_000)
  })

  it('chooses a future PM time and uses defaults for an unspecified reminder', () => {
    const completed = policy.complete({ action: 'create', event: {
      title: 'Lunch', date: '2026-09-18', start_time: '01:30', reminder_minutes: [30],
    } }, 'Add lunch today at 1:30 with a reminder')
    const intent = parseScheduleIntent(completed)
    if (intent.action !== 'create') throw new Error('Expected create')
    expect(intent.event.start_time).toBe('13:30')
    expect(intent.event.end_time).toBe('14:30')
    expect(intent.event.reminder_mode).toBe('default')
    expect(intent.event.reminder_minutes).toEqual([])
  })

  it('preserves an explicit wall-clock reminder for an all-day event', () => {
    const intent = parseScheduleIntent(policy.complete({ action: 'create', event: {
      title: 'Birthday', date: '2026-09-18', all_day: true,
    } }, 'Add Birthday today and remind me at 9 AM'))
    if (intent.action !== 'create') throw new Error('Expected create')
    expect(intent.event.reminder_mode).toBe('custom')
    expect(intent.event.reminder_local_times).toEqual(['09:00'])
  })

  it('asks when an unqualified time today has already passed in both meridiems', () => {
    const latePolicy = new AssistantEventCreationPolicy(new Date('2026-09-18T22:00:00.000Z'), 'America/New_York')
    const result = latePolicy.complete({ action: 'create', event: {
      title: 'Call', date: '2026-09-18', start_time: '01:30',
    } }, 'Schedule Call today at 1:30')
    expect(result).toMatchObject({ action: 'ask_clarification', missing_fields: ['start_time'] })
  })
})
