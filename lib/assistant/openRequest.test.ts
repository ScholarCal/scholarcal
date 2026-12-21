import { describe, expect, it } from 'vitest'

import { ClarificationReplyComposer, ScholarCalVoice } from './conversationalReply'
import { confirmCreatedEvent } from './createConfirmation'
import { answersOpenQuestion, openRequestUserTurns, withOpenRequestContext } from './openRequest'
import { SpreadTimeOptionStrategy, statedClockTimes } from './timeOptions'

const GYM_HISTORY = [
  { role: 'user', content: 'I want to go to the gym later please schedule' },
  { role: 'assistant', content: "Sure—you're free later today at 6:00 or 6:45 PM for an hour at the gym. Which works better?" },
]

describe('an answer to the assistant\'s question keeps its request (AST-017)', () => {
  it('TC-AST-OPEN-1: "8:30 Pm" after "Which works better?" is handed to the model with the gym request', () => {
    const sent = withOpenRequestContext('8:30 Pm', '8:30 Pm', GYM_HISTORY)
    expect(sent.startsWith('8:30 Pm\n\n[Context from ScholarCal, not written by the user:')).toBe(true)
    expect(sent).toContain('"I want to go to the gym later please schedule"')
    expect(sent).toContain('A clock time the user states is their choice')
  })

  it('TC-AST-OPEN-2: a message that follows a finished exchange is left alone', () => {
    const done = [...GYM_HISTORY, { role: 'user', content: '6:45' }, { role: 'assistant', content: '"Gym" was created in ScholarCal for today at 6:45 PM.' }]
    expect(withOpenRequestContext('8:30 Pm', '8:30 Pm', done)).toBe('8:30 Pm')
    expect(withOpenRequestContext('8:30 Pm', '8:30 Pm', [])).toBe('8:30 Pm')
  })

  it('TC-AST-OPEN-3: a long message is a request of its own', () => {
    const message = 'actually forget the gym, schedule dinner with Sam tomorrow at 7 PM at the usual place'
    expect(answersOpenQuestion(message, GYM_HISTORY)).toBe(false)
    expect(withOpenRequestContext(message, message, GYM_HISTORY)).toBe(message)
  })

  it('TC-AST-OPEN-4: every answer in the same open request is carried, oldest first', () => {
    const history = [...GYM_HISTORY, { role: 'user', content: '8:30 Pm' }, { role: 'assistant', content: 'For how long?' }]
    expect(openRequestUserTurns(history).map((turn) => turn.content)).toEqual(['I want to go to the gym later please schedule', '8:30 Pm'])
    expect(withOpenRequestContext('an hour', 'an hour', history)).toContain('"I want to go to the gym later please schedule" then "8:30 Pm"')
  })

  it('TC-AST-OPEN-5: when the model\'s words cannot be shown, the time the owner gave is not thrown away', () => {
    const composer = new ClarificationReplyComposer(new SpreadTimeOptionStrategy(), new ScholarCalVoice())
    const reply = composer.compose({
      // A claim that it was scheduled, with no write behind it: never shown (AST-008).
      modelMessage: "Done! I've scheduled the gym for 8:30 PM.",
      missing: [],
      requestText: '8:30 Pm',
      windows: [],
      statedClockTimes: statedClockTimes('8:30 Pm'),
      timezone: 'America/Jamaica',
      now: new Date('2026-12-02T21:00:00.000Z'),
    })
    expect(reply.assistant_message).toContain('Got it, 8:30 PM.')
    expect(reply.assistant_message).not.toContain('roughly when')
    expect(reply.assistant_message).not.toMatch(/scheduled the gym/)
  })
})

describe('what the assistant says after creating an event (AST-018)', () => {
  const base = { placement: 'in ScholarCal', timezone: 'America/Jamaica', now: new Date('2026-12-02T21:00:00.000Z') }

  it('TC-AST-DONE-1: names the event, the day and the time, and asks about a reminder', () => {
    const said = confirmCreatedEvent({ ...base, event: { title: 'Gym', startIso: '2026-12-03T01:30:00.000Z' }, hasReminder: false })
    expect(said.statement).toBe('"Gym" was created in ScholarCal for today at 8:30 PM.')
    expect(said.message).toBe('"Gym" was created in ScholarCal for today at 8:30 PM. Would you like me to add a reminder?')
  })

  it('TC-AST-DONE-2: an event that already has a reminder is not asked about one', () => {
    const said = confirmCreatedEvent({ ...base, event: { title: 'Gym', startIso: '2026-12-04T01:30:00.000Z' }, hasReminder: true })
    expect(said.message).toBe('"Gym" was created in ScholarCal for tomorrow at 8:30 PM.')
  })

  it('TC-AST-DONE-3: a later day is named, and an all-day event has no clock time', () => {
    const said = confirmCreatedEvent({
      ...base, placement: 'on “Family”', event: { title: 'Trip', startIso: '2026-12-16T05:00:00.000Z', allDay: true }, hasReminder: true,
      warnings: ['Reminder scheduling failed: offline'],
    })
    expect(said.message).toBe('"Trip" was created on “Family” for Wed, Dec 16, all day. Reminder scheduling failed: offline')
  })
})
