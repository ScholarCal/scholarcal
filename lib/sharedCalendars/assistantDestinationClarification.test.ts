import { describe, expect, it } from 'vitest'
import type { AccessibleSharedCalendar } from './access'
import { AssistantCalendarConversationPolicy, resolveDestinationFromClarification } from './assistantDestinationClarification'

/**
 * Reproduces a real failure.
 *
 *   user      "add hanging out with lici and daniel to my friends calendar. 8pm today"
 *   assistant "Which shared calendar should I use: “Team”, “Hanna & Ethan”, “friends”?"
 *   user      "friends"
 *   assistant "Done — I scheduled Hanging out with Lici and Daniel..."
 *
 * The event was written to the personal calendar. resolveAssistantCalendarDestination
 * only inspects the current message and requires a calendar cue word, so a bare
 * "friends" matched nothing and fell through to Personal, while the assistant still
 * reported success.
 */

const CALENDARS: AccessibleSharedCalendar[] = [
  { id: 'cal-team', name: 'Team', role: 'editor' } as AccessibleSharedCalendar,
  { id: 'cal-hanna', name: 'Hanna & Ethan', role: 'editor' } as AccessibleSharedCalendar,
  { id: 'cal-friends', name: 'friends', role: 'editor' } as AccessibleSharedCalendar,
]

const ASKED = 'Which shared calendar should I use: “Team”, “Hanna & Ethan”, “friends”? Nothing was scheduled yet.'

function history(lastAssistant: string, lastUser = 'put it in my friends shared calendar, not my personal') {
  return [
    { role: 'user' as const, content: lastUser },
    { role: 'assistant' as const, content: lastAssistant },
  ]
}

describe('answering a destination clarification', () => {
  it('retains a user named destination through a short time follow-up', () => {
    const result = new AssistantCalendarConversationPolicy().resolve('5 minutes', CALENDARS, [
      { role: 'user', content: 'Schedule hi KK on my friends calendar today right now' },
      { role: 'assistant', content: 'How long should it last?' },
    ])
    expect(result.kind).toBe('shared')
    if (result.kind === 'shared') expect(result.destination.sharedCalendarId).toBe('cal-friends')
  })
  it('TC-ADC-01: a bare calendar name resolves to that calendar', () => {
    const result = resolveDestinationFromClarification('friends', CALENDARS, history(ASKED))
    expect(result?.kind).toBe('shared')
    expect(result?.kind === 'shared' && result.destination.sharedCalendarId).toBe('cal-friends')
  })

  it('TC-ADC-02: tolerates casing, punctuation and a light wrapper', () => {
    for (const reply of ['Friends', 'friends.', 'the friends one', 'use “friends”']) {
      const result = resolveDestinationFromClarification(reply, CALENDARS, history(ASKED))
      expect(result?.kind === 'shared' && result.destination.sharedCalendarId).toBe('cal-friends')
    }
  })

  it('TC-ADC-03: matches a multi-word calendar name', () => {
    const result = resolveDestinationFromClarification('Hanna & Ethan', CALENDARS, history(ASKED))
    expect(result?.kind === 'shared' && result.destination.sharedCalendarId).toBe('cal-hanna')
  })
})

describe('it cannot hijack an ordinary turn', () => {
  it('TC-ADC-04: returns null when the assistant did not just ask which calendar', () => {
    // Without this the word "friends" in any sentence could reroute a write.
    const notAsked = history('Want a reminder for that?')
    expect(resolveDestinationFromClarification('friends', CALENDARS, notAsked)).toBeNull()
  })

  it('TC-ADC-05: returns null with no history at all', () => {
    expect(resolveDestinationFromClarification('friends', CALENDARS, [])).toBeNull()
  })

  it('TC-ADC-06: returns null when the reply names no offered calendar', () => {
    expect(resolveDestinationFromClarification('actually never mind', CALENDARS, history(ASKED))).toBeNull()
    expect(resolveDestinationFromClarification('personal', CALENDARS, history(ASKED))).toBeNull()
  })

  it('TC-ADC-07: only calendars the assistant actually offered are eligible', () => {
    // "Team" exists and is writable, but was not among the offered names, so a
    // reply of "Team" must not silently select it.
    const askedOnlyTwo = history('Which shared calendar should I use: “Hanna & Ethan”, “friends”?')
    expect(resolveDestinationFromClarification('Team', CALENDARS, askedOnlyTwo)).toBeNull()
  })

  it('TC-ADC-08: a full new scheduling request is not treated as an answer', () => {
    const result = resolveDestinationFromClarification(
      'actually schedule dinner with mom tomorrow at 7',
      CALENDARS,
      history(ASKED),
    )
    expect(result).toBeNull()
  })
})

describe('authorization is still enforced', () => {
  it('TC-ADC-09: a viewer calendar answers with read-only, never a write', () => {
    const viewerOnly: AccessibleSharedCalendar[] = [
      { id: 'cal-ro', name: 'Lecture Series', role: 'viewer' } as AccessibleSharedCalendar,
    ]
    const asked = history('Which shared calendar should I use: “Lecture Series”?')
    const result = resolveDestinationFromClarification('Lecture Series', viewerOnly, asked)
    expect(result?.kind).toBe('clarification')
    expect(result?.kind === 'clarification' && result.code).toBe('SHARED_CALENDAR_READ_ONLY')
  })

  it('TC-ADC-10: an answer matching two offered calendars asks again rather than guessing', () => {
    const twins: AccessibleSharedCalendar[] = [
      { id: 'a', name: 'friends', role: 'editor' } as AccessibleSharedCalendar,
      { id: 'b', name: 'friends', role: 'editor' } as AccessibleSharedCalendar,
    ]
    const asked = history('Which shared calendar should I use: “friends”, “friends”?')
    const result = resolveDestinationFromClarification('friends', twins, asked)
    expect(result?.kind).toBe('clarification')
    expect(result?.kind === 'clarification' && result.code).toBe('SHARED_CALENDAR_AMBIGUOUS')
  })
})
