import { describe, expect, it } from 'vitest'
import { findFreeWindows } from '@/lib/scheduling/freeWindows'
import {
  ClarificationReplyComposer,
  ScholarCalVoice,
  claimsUnverifiedCommit,
  missingDetailsFrom,
} from './conversationalReply'
import { SpreadTimeOptionStrategy } from './timeOptions'

const timezone = 'America/New_York'
const now = new Date('2026-11-23T19:35:00Z') // Monday 2:35 PM
const windows = findFreeWindows([], { timezone, now, bufferMinutes: 15 })
const composer = new ClarificationReplyComposer(new SpreadTimeOptionStrategy(), new ScholarCalVoice())
const base = { windows, timezone, now }

const FIXED_LINES = [
  'I need a little more information before I can schedule that.',
  'What time should I schedule it?',
]

describe('claimsUnverifiedCommit (AST-008)', () => {
  it.each([
    'What time should I set it for?',
    'Want it scheduled for tonight or tomorrow?',
    'I can set that up for 7 PM. Does that work?',
    'When should this be scheduled?',
    'Should I add it to Personal?',
    'When should I set it, tonight or tomorrow?',
    'Got it, should I put it at 7 or 8?',
    'How about I set it to repeat daily?',
    "Why don't I put it at 8?",
  ])('lets a question or offer through: %s', (text) => {
    expect(claimsUnverifiedCommit(text)).toBe(false)
  })

  it.each([
    'Done!',
    'I scheduled it for 7 PM.',
    'Added to your list. Anything else?',
    "You're all set.",
    'It is on your calendar.',
    'Your reminder was cancelled.',
    "I've set your reminder for 7 PM.",
    'I set it for 7 PM.',
    'I scheduled it for 7 PM, does that work?',
    'Added it for 7, does that work?',
    'I have put it at 8. Anything else?',
  ])('still blocks a claim that a write happened: %s', (text) => {
    expect(claimsUnverifiedCommit(text)).toBe(true)
  })
})

describe('ClarificationReplyComposer (AST-008, AST-009)', () => {
  it('keeps the model\'s own words and offers open times for "this evening"', () => {
    const reply = composer.compose({
      ...base,
      modelMessage: 'What time this evening should I set the "Cancel Higgsfield" reminder for?',
      missing: ['time'],
      requestText: 'cancel higgsfield this evening',
      subject: 'Cancel Higgsfield',
    })
    expect(reply.assistant_message).toContain('What time this evening should I set the "Cancel Higgsfield" reminder for?')
    expect(reply.assistant_message).toContain('5:00 PM, 6:30 PM or 8:00 PM')
    expect(reply.time_options.map((option) => option.label)).toEqual(['Today 5:00 PM', 'Today 6:30 PM', 'Today 8:00 PM'])
  })

  it('never sends the old fixed lines when the model wrote nothing usable', () => {
    for (const modelMessage of ['', 'Done, added it!']) {
      const withTime = composer.compose({ ...base, modelMessage, missing: ['time'], requestText: 'and cancel higgsfield too cancel highsfield this evening', subject: 'Cancel Higgsfield' })
      const noWindows = composer.compose({ ...base, windows: [], modelMessage, missing: ['time'], requestText: 'and cancel higgsfield too', subject: null })
      const other = composer.compose({ ...base, modelMessage, missing: [], requestText: 'hmm', subject: null })
      for (const reply of [withTime, noWindows, other]) {
        expect(FIXED_LINES).not.toContain(reply.assistant_message)
        expect(reply.assistant_message).not.toMatch(/need (?:a little )?more information/i)
        expect(claimsUnverifiedCommit(reply.assistant_message)).toBe(false)
      }
      expect(withTime.assistant_message).toContain('Cancel Higgsfield')
      expect(withTime.time_options).toHaveLength(3)
      expect(noWindows.time_options).toEqual([])
    }
  })

  it('trusts times the model picked and described itself', () => {
    const reply = composer.compose({
      ...base,
      modelMessage: 'Ooh, easy. I can do 7 or 8:30 this evening, which one?',
      modelTimeOptions: [
        { date: '2026-11-23', start_time: '19:00' },
        { date: '2026-11-23', start_time: '20:30' },
      ],
      missing: ['time'],
      requestText: 'cancel higgsfield this evening',
    })
    expect(reply.assistant_message).toBe('Ooh, easy. I can do 7 or 8:30 this evening, which one?')
    expect(reply.time_options.map((option) => option.label)).toEqual(['Today 7:00 PM', 'Today 8:30 PM'])
  })

  it('says so when this evening is full and offers the next open times', () => {
    const full = findFreeWindows(
      [{ start_time: '2026-11-23T21:00:00Z', end_time: '2026-11-24T03:00:00Z' }],
      { timezone, now, bufferMinutes: 15 },
    )
    const reply = composer.compose({ ...base, windows: full, modelMessage: '', missing: ['time'], requestText: 'cancel higgsfield this evening', subject: 'Cancel Higgsfield' })
    expect(reply.assistant_message).toContain("Nothing's open this evening")
    expect(reply.time_options).toHaveLength(3)
  })

  it('offers no times when the question is not about time', () => {
    const reply = composer.compose({ ...base, modelMessage: 'Which Hanna do you mean?', missing: ['other'], requestText: 'lunch with hanna tonight' })
    expect(reply).toEqual({ assistant_message: 'Which Hanna do you mean?', time_options: [] })
  })
})

describe('missingDetailsFrom', () => {
  it('maps model field names to what is missing', () => {
    expect(missingDetailsFrom(['date', 'end_time', 'title', 'weird'])).toEqual(['date', 'time', 'title', 'other'])
    expect(missingDetailsFrom(undefined)).toEqual([])
  })
})

describe('ClarificationReplyComposer with a known date (AST-009)', () => {
  it('offers times on the event\'s own date, not today', () => {
    const reply = composer.compose({
      ...base, modelMessage: '', missing: ['time'], requestText: 'registration session on the 25th',
      subject: 'Registration Session', targetDate: '2026-11-25',
    })
    expect(reply.time_options).toHaveLength(3)
    expect(reply.time_options.every((option) => option.day === 'Wed, Nov 25')).toBe(true)
  })

  it('offers nothing rather than another day when that date is outside the free-time search', () => {
    const reply = composer.compose({
      ...base, modelMessage: 'What time does it start on July 23?', missing: ['time'], requestText: 'registration on july 23',
      targetDate: '2027-07-23',
    })
    expect(reply).toEqual({ assistant_message: 'What time does it start on July 23?', time_options: [] })
  })

  it('does not bolt time options onto a question about something else', () => {
    const reply = composer.compose({
      ...base, modelMessage: 'How often should each activity be, and how long?', missing: ['other', 'time'], requestText: 'plan my trip tonight',
    })
    expect(reply.time_options).toEqual([])
    expect(reply.assistant_message).toBe('How often should each activity be, and how long?')
  })

  it('asks which day when no day is known, instead of guessing one', () => {
    const reply = composer.compose({ ...base, modelMessage: '', missing: ['date', 'time'], requestText: 'remind me to cancel elevenlabs', subject: 'Cancel ElevenLabs' })
    expect(reply.time_options).toEqual([])
    expect(reply.assistant_message).toBe('Almost there with "Cancel ElevenLabs"! Just one thing: which day works (I can find the open times)?')
  })
})

describe('times the model offers are checked against free time (AST-009)', () => {
  const busy = findFreeWindows(
    [{ start_time: '2026-11-23T23:00:00Z', end_time: '2026-11-24T00:00:00Z' }], // 6-7 PM
    { timezone, now, bufferMinutes: 15 },
  )

  it('drops a time that overlaps a commitment and rebuilds the words to match the buttons', () => {
    const reply = composer.compose({
      ...base, windows: busy,
      modelMessage: 'I can do 6 or 8 this evening, which one?',
      modelTimeOptions: [{ date: '2026-11-23', start_time: '18:00' }, { date: '2026-11-23', start_time: '20:00' }],
      missing: ['time'], requestText: 'cancel higgsfield this evening', subject: 'Cancel Higgsfield',
    })
    expect(reply.time_options.map((option) => option.label)).toEqual(['Today 8:00 PM'])
    expect(reply.assistant_message).not.toContain('6 or 8')
    expect(reply.assistant_message).toContain('8:00 PM')
  })

  it('picks its own open times when none of the model\'s fit', () => {
    const reply = composer.compose({
      ...base, windows: busy,
      modelMessage: '6 this evening?',
      modelTimeOptions: [{ date: '2026-11-23', start_time: '18:00' }],
      missing: ['time'], requestText: 'cancel higgsfield this evening',
    })
    expect(reply.time_options.length).toBeGreaterThan(0)
    expect(reply.time_options.every((option) => option.label !== 'Today 6:00 PM')).toBe(true)
    expect(reply.assistant_message).not.toContain('6 this evening?')
  })
})

describe('a request that already has a clock time (AST-009)', () => {
  it('holds a fixed start even when the request also has a deadline', () => {
    const reply = composer.compose({
      ...base,
      statedClockTimes: [{ minutes: 600, meridiemKnown: true, role: 'start' }, { minutes: 660, meridiemKnown: true, role: 'limit' }],
      modelMessage: 'Tuesday at 9 AM or Thursday at 10 AM?',
      modelTimeOptions: [{ date: '2026-11-24', start_time: '09:00' }, { date: '2026-11-26', start_time: '10:00' }],
      missing: ['date'], requestText: 'book a call at 10 AM one day this week, done by 11 AM', subject: 'Call',
    })
    expect(reply.time_options.map((option) => option.label)).toEqual(['Thu, Nov 26 10:00 AM'])
  })

  it('keeps open day choices the model offered at that time', () => {
    const reply = composer.compose({
      ...base, statedClockTimes: [{ minutes: 600, meridiemKnown: true, role: 'start' }],
      modelMessage: 'Haircut at 10 AM, nice. Tuesday or Thursday?',
      modelTimeOptions: [{ date: '2026-11-24', start_time: '10:00' }, { date: '2026-11-26', start_time: '10:00' }],
      missing: ['date'], requestText: 'book a haircut at 10am one day this week', subject: 'Haircut',
    })
    expect(reply.assistant_message).toBe('Haircut at 10 AM, nice. Tuesday or Thursday?')
    expect(reply.time_options.map((option) => option.label)).toEqual(['Tomorrow 10:00 AM', 'Thu, Nov 26 10:00 AM'])
  })

  it('never invents other clock times for it', () => {
    const reply = composer.compose({
      ...base, statedClockTimes: [{ minutes: 1140, meridiemKnown: true, role: 'start' }],
      modelMessage: 'What should I call the 7 PM thing tonight?', missing: ['time'], requestText: 'something at 7pm tonight',
    })
    expect(reply).toEqual({ assistant_message: 'What should I call the 7 PM thing tonight?', time_options: [] })
  })

  it('drops day choices the model moved to another clock time, and its words about them', () => {
    const reply = composer.compose({
      ...base, statedClockTimes: [{ minutes: 600, meridiemKnown: true, role: 'start' }],
      modelMessage: 'Tuesday at 2 PM or Thursday at 10 AM?',
      modelTimeOptions: [{ date: '2026-11-24', start_time: '14:00' }, { date: '2026-11-26', start_time: '10:00' }],
      missing: ['date'], requestText: 'book a haircut at 10am one day this week', subject: 'Haircut',
    })
    expect(reply.time_options.map((option) => option.label)).toEqual(['Thu, Nov 26 10:00 AM'])
    expect(reply.assistant_message).not.toContain('2 PM')
    expect(reply.assistant_message).toContain('10:00 AM')
  })
})

