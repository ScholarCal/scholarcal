import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { IntentFormChecker, defaultIntentFieldRules, type IntentFieldRule } from './intentForm'
import { createScheduleIntentFormChecker } from './scheduleReplyNormalizer'

// AST-012. The intent is checked like a form: each field is put into the format
// the schema asks for when that is unambiguous, and every field that is still
// wrong is named. Nothing is guessed and no model is called.
const checker = createScheduleIntentFormChecker()
const EVENT_ID = '0b9f3c1e-6f0a-4c56-9d0c-2f1f6f1f2a11'

function create(event: Record<string, unknown>) {
  return { action: 'create', event: { title: 'Dentist', date: '2026-11-24', start_time: '15:00', end_time: '16:00', ...event } }
}

describe('schedule intent form: field formats (AST-012)', () => {
  it('passes a correct request through untouched', () => {
    const intent = create({})
    const result = checker.check(intent)
    expect(result.check).toEqual({ status: 'valid', action: 'create', fieldRepairs: [], problems: [] })
    expect(result.intent).toEqual(intent)
  })

  it('writes clock times as HH:MM', () => {
    const result = checker.check(create({ start_time: '3:00 PM', end_time: '16:00:00' }))
    expect(result.check.status).toBe('repaired')
    expect(result.intent).toMatchObject({ event: { start_time: '15:00', end_time: '16:00' } })
    expect(result.check.fieldRepairs).toEqual([
      { field: 'event.start_time', repair: 'clock_time_format' },
      { field: 'event.end_time', repair: 'clock_time_format' },
    ])
  })

  it.each([
    ['9:05', '09:05'], ['9am', '09:00'], ['12 AM', '00:00'], ['12:30 p.m.', '12:30'], ['16:00:00', '16:00'],
  ])('reads %s as %s', (written, expected) => {
    expect(checker.check(create({ start_time: written })).intent).toMatchObject({ event: { start_time: expected } })
  })

  it.each(['25:5', '9', 'noonish', '13:00 PM', '2026-11-24T09:30:00Z', '2026-11-25T23:00:00'])('does not guess a time from %s', (written) => {
    const result = checker.check(create({ start_time: written }))
    expect(result.check.status).toBe('invalid')
    expect(result.check.problems).toEqual([{ field: 'event.start_time', problem: 'wrong_format' }])
    expect(result.intent).toMatchObject({ event: { start_time: written } })
  })

  it.each([
    ['start_time', '25:00'], ['end_time', '23:60'], ['date', '2026-13-40'], ['date', '2026-02-30'], ['end_date', '2027-02-29'],
  ])('rejects the impossible %s %s', (field, written) => {
    const result = checker.check(create({ [field]: written }))
    expect(result.check.status).toBe('invalid')
    expect(result.check.problems).toEqual([{ field: `event.${field}`, problem: 'wrong_format' }])
  })

  it('accepts the edges of a real day and a leap day', () => {
    expect(checker.check(create({ start_time: '00:00', end_time: '23:59', date: '2028-02-29' })).check.status).toBe('valid')
  })

  it('writes dates as YYYY-MM-DD, and never guesses day/month order', () => {
    expect(checker.check(create({ date: '2026-1-5' })).intent).toMatchObject({ event: { date: '2026-01-05' } })
    // A date and time in one field says more than the field holds; dropping half could change the event.
    expect(checker.check(create({ date: '2026-11-24T15:00:00' })).check.problems).toEqual([{ field: 'event.date', problem: 'wrong_format' }])
    const ambiguous = checker.check(create({ date: '11/12/2026' }))
    expect(ambiguous.check.problems).toEqual([{ field: 'event.date', problem: 'wrong_format' }])
    expect(checker.check(create({ date: '2026-13-4' })).check.status).toBe('invalid')
  })

  it('turns number and yes/no text into numbers and booleans', () => {
    const result = checker.check({ action: 'study_blocks', block_count: '2', subjects: [], duration_minutes: '90', time_window: 'Tonight' })
    expect(result.check.status).toBe('repaired')
    expect(result.intent).toEqual({ action: 'study_blocks', block_count: 2, subjects: [], duration_minutes: 90, time_window: 'tonight' })
    expect(checker.check(create({ all_day: 'false' })).intent).toMatchObject({ event: { all_day: false } })
  })

  it('treats null or empty as "not filled in" where the field is optional', () => {
    const result = checker.check(create({ all_day: true, start_time: null, end_time: '', participants: null }))
    expect(result.check.status).toBe('repaired')
    expect(result.intent).toEqual({ action: 'create', event: { title: 'Dentist', date: '2026-11-24', all_day: true } })
    expect(result.check.fieldRepairs.map((repair) => repair.repair)).toEqual(['cleared_empty_value', 'cleared_empty_value', 'cleared_empty_value'])
  })

  it('wraps one name into a list, but does not split text it would have to guess at', () => {
    expect(checker.check(create({ participants: 'Sam' })).intent).toMatchObject({ event: { participants: ['Sam'] } })
    const several = checker.check(create({ participants: 'Sam, Alex' }))
    expect(several.check.problems).toEqual([{ field: 'event.participants', problem: 'wrong_type' }])
  })

  it('matches the action and options whatever their letter case', () => {
    const result = checker.check({ action: ' Create ', event: { title: 'Dentist', date: '2026-11-24', all_day: true, meeting_link: 'Zoom' } })
    expect(result.check).toMatchObject({ status: 'repaired', action: 'create' })
    expect(result.intent).toMatchObject({ action: 'create', event: { meeting_link: 'zoom' } })
  })
})

describe('schedule intent form: naming what is wrong (AST-012)', () => {
  it('names every missing required field', () => {
    const result = checker.check({ action: 'create', event: { title: '', start_time: '15:00', end_time: '16:00' } })
    expect(result.check.status).toBe('invalid')
    expect(result.check.problems).toEqual([
      { field: 'event.title', problem: 'missing' },
      { field: 'event.date', problem: 'missing' },
    ])
  })

  it('reports a rule that spans fields with the schema\'s own words', () => {
    const result = checker.check({ action: 'create', event: { title: 'Dentist', date: '2026-11-24' } })
    expect(result.check.problems).toEqual([
      { field: 'event', problem: 'rule', detail: 'start_time and end_time are required unless all_day is true' },
    ])
  })

  it('an update or cancel must name a real event id', () => {
    expect(checker.check({ action: 'cancel', event: { id: 'dentist' } }).check.problems).toEqual([{ field: 'event.id', problem: 'wrong_format' }])
    expect(checker.check({ action: 'update', event: { id: EVENT_ID, start_time: '9:00' } }).check.status).toBe('repaired')
    expect(checker.check({ action: 'update', event: { id: EVENT_ID } }).check.status).toBe('invalid')
  })

  it('never puts the model\'s own text into a problem', () => {
    const result = checker.check({ action: 'send_email', to: ['not-an-address'], subject: 'Hi', body: 'x', provider: 'yahoo' })
    expect(JSON.stringify(result.check)).not.toMatch(/not-an-address|yahoo/)
    expect(result.check.problems).toEqual([
      { field: 'provider', problem: 'not_an_option' },
      { field: 'to.0', problem: 'wrong_format' },
    ])
  })

  it('an action the assistant does not have is invalid; a missing intent is "none"', () => {
    expect(checker.check({ action: 'delete_everything' }).check).toEqual({
      status: 'invalid', action: null, fieldRepairs: [], problems: [{ field: 'action', problem: 'not_an_option' }],
    })
    expect(checker.check({ assistant_message: 'hi' }).check.problems).toEqual([{ field: 'action', problem: 'missing' }])
    expect(checker.check(null).check).toEqual({ status: 'none', action: null, fieldRepairs: [], problems: [] })
    expect(checker.check('create').check.problems).toEqual([{ field: '', problem: 'wrong_type' }])
  })

  it('leaves replies with no fields to check as "unchecked"', () => {
    const intent = { action: 'ask_clarification', missing_fields: ['start_time'] }
    expect(checker.check(intent)).toEqual({ intent, check: { status: 'unchecked', action: 'ask_clarification', fieldRepairs: [], problems: [] } })
    expect(checker.check({ action: 'greet' }).check.status).toBe('unchecked')
  })

  it('does not change the intent it was given', () => {
    const intent = create({ start_time: '3pm' })
    checker.check(intent)
    expect(intent.event.start_time).toBe('3pm')
  })
})

describe('IntentFormChecker (AST-012)', () => {
  const forms = { ping: z.object({ action: z.literal('ping'), count: z.number().int() }) }

  it('takes its forms and its rules from outside, so a new action or repair is an addition', () => {
    const double: IntentFieldRule = { name: 'spelled_number', fix: (value) => (value === 'two' ? { value: 2 } : null) }
    const plain = new IntentFormChecker(forms, defaultIntentFieldRules())
    const extended = new IntentFormChecker(forms, [...defaultIntentFieldRules(), double])
    expect(plain.check({ action: 'ping', count: 'two' }).check.status).toBe('invalid')
    expect(extended.check({ action: 'ping', count: 'two' })).toEqual({
      intent: { action: 'ping', count: 2 },
      check: { status: 'repaired', action: 'ping', fieldRepairs: [{ field: 'count', repair: 'spelled_number' }], problems: [] },
    })
  })

  it('keeps a repair only when the form then accepts that field', () => {
    const wrong: IntentFieldRule = { name: 'made_up', fix: () => ({ value: 'still not a number' }) }
    const result = new IntentFormChecker(forms, [wrong]).check({ action: 'ping', count: 'x' })
    expect(result.intent).toEqual({ action: 'ping', count: 'x' })
    expect(result.check.fieldRepairs).toEqual([])
  })
})
