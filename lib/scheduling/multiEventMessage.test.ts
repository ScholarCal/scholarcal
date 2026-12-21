import { describe, expect, it } from 'vitest'
import { inferMultiEventWorkflowFromMessage, inferTitleFromSegment, parseClockToken, splitSchedulingSegments } from './multiEventMessage'

const TODAY = '2026-07-31'
const TZ = 'America/New_York'

const infer = (message: string) => inferMultiEventWorkflowFromMessage(message, TODAY, TZ)

describe('inferMultiEventWorkflowFromMessage — durations are not clock ranges', () => {
  // The reported failure, verbatim. This parser runs before the LLM and wins
  // outright, so the model never saw the message and no prompt change could
  // have helped. It produced:
  //   "I Need"                                              06:00-07:00
  //   "Hours CEN Homework. CEN Exam 2 Hours, Exam Study..."  06:00-20:00
  const REPORTED =
    'i need 6-7 hours for my CEN homework. the CEN exam 2 hours, exam study 2 hours, stats exam 6-8pm'

  it('does not claim the reported message at all', () => {
    // Only "6-8pm" is a real clock range, and one range is not a multi-event
    // workflow — so this falls through to the model, which is the whole point.
    expect(infer(REPORTED)).toBeNull()
  })

  it('never invents an event titled from a sentence fragment', () => {
    const result = infer(REPORTED)
    const titles = result?.steps.map((s) => s.params.title) ?? []
    expect(titles).not.toContain('I Need')
    for (const title of titles) {
      expect(title).not.toMatch(/^(I|Hours|The)\b/)
    }
  })

  it.each([
    'i need 6-7 hours for homework and 2-3 hours for reading',
    'block 1-2 hrs for email and 3-4 hrs for the deck',
    'spend 30-45 minutes on stretching and 20-30 minutes on cardio',
  ])('ignores duration phrases: %s', (message) => {
    expect(infer(message)).toBeNull()
  })

  it('ignores bare ambiguous ranges with no am/pm or colon', () => {
    // "2-3" and "4-5" could be hours or o'clock; the model reads the sentence.
    expect(infer('do laundry 2-3 and dishes 4-5')).toBeNull()
  })
})

describe('inferMultiEventWorkflowFromMessage — real clock ranges still work', () => {
  it('handles two explicit ranges', () => {
    const result = infer('gym 7-8am and standup 9:00-9:30am')
    expect(result?.steps).toHaveLength(2)
    expect(result?.steps[0].params).toMatchObject({ start_time: '07:00', end_time: '08:00' })
    expect(result?.steps[1].params).toMatchObject({ start_time: '09:00', end_time: '09:30' })
  })

  it('carries the meridiem from the end of a range back to its start', () => {
    // "6-8pm" is 18:00-20:00. Reading the 6 as 06:00 turned a two-hour evening
    // event into a fourteen-hour one.
    const result = infer('dinner 6-8pm and cleanup 8:30-9pm')
    expect(result?.steps[0].params).toMatchObject({ start_time: '18:00', end_time: '20:00' })
    expect(result?.steps[1].params).toMatchObject({ start_time: '20:30', end_time: '21:00' })
  })

  it('never emits an implausibly long event from a single range', () => {
    const result = infer('study 6-8pm and review 9-10pm')
    for (const step of result?.steps ?? []) {
      const [sh, sm] = step.params.start_time.split(':').map(Number)
      const [eh, em] = step.params.end_time.split(':').map(Number)
      const minutes = (eh * 60 + em) - (sh * 60 + sm)
      expect(minutes).toBeGreaterThan(0)
      expect(minutes).toBeLessThanOrEqual(8 * 60)
    }
  })

  it('needs at least two events to claim the message', () => {
    expect(infer('stats exam 6-8pm')).toBeNull()
  })
})

describe('inferMultiEventWorkflowFromMessage — dated and recurring requests fail closed', () => {
  it('does not collapse an explicitly dated multi-week schedule onto today', () => {
    const request = `
      Mandatory meeting Friday 2026-08-21 from 11:00 AM-4:30 PM.
      Team meeting Friday 2026-08-28 from 10:30-11:30 AM.
      Pedagogy every Monday from 2026-08-31 through 2026-12-07, 10:00-11:00 AM.
      Lab on these Tuesdays only: 2026-09-08, 2026-09-15, 2026-09-22, 10:00-11:50 AM.
    `

    expect(infer(request)).toBeNull()
  })

  it.each([
    'tomorrow: gym 7-8am and standup 9-9:30am',
    'every Friday, gym 7-8am and standup 9-9:30am',
    'on Monday, gym 7-8am and standup 9-9:30am',
    'August 21: orientation 11am-4:30pm and dinner 6-7pm',
    '09/04/2026: gym 7-8am and standup 9-9:30am',
  ])('leaves non-today placement to the full parser: %s', (message) => {
    expect(infer(message)).toBeNull()
  })
})

describe('parseClockToken', () => {
  it('inherits a meridiem when the token has none', () => {
    expect(parseClockToken('6', '', 'pm')).toEqual({ hour: 18, minute: 0 })
    expect(parseClockToken('6', '', 'am')).toEqual({ hour: 6, minute: 0 })
  })

  it('prefers its own meridiem over an inherited one', () => {
    expect(parseClockToken('6am', '', 'pm')).toEqual({ hour: 6, minute: 0 })
  })

  it('rejects a non-clock token', () => {
    expect(parseClockToken('99', '')).toBeNull()
    expect(parseClockToken('abc', '')).toBeNull()
  })
})

describe('splitSchedulingSegments — quoted titles and ampersands stay whole', () => {
  // The agent-reported failure: a long multi-item recurring request with quoted
  // titles came back as a clarification listing title fragments, because the
  // comma/"and" splitter cut inside the quotes.
  const REPORTED = 'Every Monday and Wednesday next week block "Research, Outreach and Sales" 7-9pm, '
    + 'and on Friday the 21st add "Admin & Billing" 6-7pm'

  it('never splits inside double quotes', () => {
    const segments = splitSchedulingSegments(REPORTED).map((segment) => segment.trim()).filter(Boolean)
    expect(segments).toContain('Wednesday next week block "Research, Outreach and Sales" 7-9pm')
    expect(segments.some((segment) => segment.includes('"Admin & Billing"'))).toBe(true)
    expect(segments.some((segment) => segment === 'Outreach' || segment.startsWith('Sales'))).toBe(false)
  })

  it('treats & as part of a title, not a separator', () => {
    expect(splitSchedulingSegments('schedule R&D review & planning')).toEqual(['schedule R&D review & planning'])
  })

  it('honors curly quotes and quoted single-quote titles but not apostrophes', () => {
    expect(splitSchedulingSegments('add \u201cSign, Seal and Deliver\u201d tomorrow')).toEqual(['add \u201cSign, Seal and Deliver\u201d tomorrow'])
    expect(splitSchedulingSegments("add 'Q&A, prep and review' tomorrow")).toEqual(["add 'Q&A, prep and review' tomorrow"])
    expect(splitSchedulingSegments("Ethan's review and Ana's demo")).toEqual(["Ethan's review", "Ana's demo"])
  })

  it('still splits a plain list exactly as before', () => {
    expect(splitSchedulingSegments('sign the policy, work on homework and pack')).toEqual([
      'sign the policy', 'work on homework', 'pack',
    ])
  })

  it('uses a quoted span verbatim as the inferred title', () => {
    expect(inferTitleFromSegment('next week block "Research, Outreach and Sales" 7-9pm', 0)).toBe('Research, Outreach and Sales')
    expect(inferTitleFromSegment('schedule a meeting with the team', 0)).toBe('Meeting With Team')
  })
})
