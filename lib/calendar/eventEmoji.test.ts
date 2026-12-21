import { describe, expect, it } from 'vitest'
import { eventEmoji, reminderPushText, startsWithEmoji, withEventEmoji } from './eventEmoji'

describe('event theme emoji (NTF-015)', () => {
  it.each([
    ['Young Adult Bible Study', '✝️'],
    ['Sunday worship', '✝️'],
    ['Prayer meeting', '✝️'],
    ['COP3410C Midterm 2', '📝'],
    ['Quiz 4 [MAC2233 022 18509]', '📝'],
    ['Final Exam  [COP3410C 001 20209]', '📝'],
    ['Intro Data Science lecture', '📚'],
    ['Methods of Calculus class', '📚'],
    ['COP 3035C LA Team Meeting (Tentative)', '🤝'],
    ['1:1 with Golden', '🤝'],
    ['Weekly sync', '🤝'],
    ['Gym', '🏋️'],
    ["Mom's birthday", '🎂'],
    ['Flight to Orlando', '✈️'],
    ['Dentist', '🩺'],
    ['Lunch with Sam', '🍽️'],
    ['Magic game', '🏀'],
    ['Band rehearsal', '🎵'],
    ['Hackathon kickoff', '💻'],
    ['Interview with Acme', '💼'],
    ['Project deadline', '⏰'],
    ['Data Structures & Algorithms Analysis Python', '🗓️'],
    ['', '🗓️'],
  ])('%s → %s', (title, emoji) => {
    expect(eventEmoji({ title })).toBe(emoji)
  })

  it('falls back to the description, then the event type', () => {
    expect(eventEmoji({ title: 'Wednesday night', description: 'Bible study at the church' })).toBe('✝️')
    expect(eventEmoji({ title: 'HW 3.2', type: 'assignment' })).toBe('⏰')
    expect(eventEmoji({ title: 'Something', type: 'unknown' })).toBe('🗓️')
  })

  it("keeps main's push wording and never doubles an emoji already in the title", () => {
    const data = (title: string) => ({ kind: 'event_reminder', title, start_time: '2026-11-20T00:00:00Z' })
    expect(reminderPushText({ title: 'Reminder: Young Adult Bible Study', body: 'Young Adult Bible Study starts in 15 minutes.', data: data('Young Adult Bible Study') }))
      .toEqual({ title: '✝️ Reminder: Young Adult Bible Study', body: 'Young Adult Bible Study starts in 15 minutes.' })
    expect(reminderPushText({ title: 'Reminder: 🎉 Party', body: '🎉 Party starts in 15 minutes.', data: data('🎉 Party') }))
      .toEqual({ title: 'Reminder: 🎉 Party', body: '🎉 Party starts in 15 minutes.' })
    expect(reminderPushText({ title: 'Invitation', body: 'Sam invited you', data: { kind: 'invitation' } }))
      .toEqual({ title: 'Invitation', body: 'Sam invited you' })
    expect(withEventEmoji('✝️ Already themed', '📝')).toBe('✝️ Already themed')
    expect(startsWithEmoji('🗓️ x')).toBe(true)
    expect(startsWithEmoji('x 🗓️')).toBe(false)
  })
})
