import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const { TRAY_BUBBLE, reminderDeduper, reminderKey, trayBubblePosition, trayBubbleText } = load('./tray-bubble.js')

const laptop = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 38, width: 1512, height: 944 } }
const external = { bounds: { x: 1512, y: -200, width: 2560, height: 1440 }, workArea: { x: 1512, y: -175, width: 2560, height: 1415 } }

describe('menu-bar reminder bubble (CMP-015)', () => {
  it('TC-CMP-TRAY-01: centres the bubble under the icon, inside the screen of the icon', () => {
    expect(trayBubblePosition({ x: 1100, y: 0, width: 30, height: 37 }, TRAY_BUBBLE, [laptop])).toEqual({ x: 965, y: 41 })
    // Near the right edge it is pulled back on screen.
    expect(trayBubblePosition({ x: 1490, y: 0, width: 22, height: 37 }, TRAY_BUBBLE, [laptop])).toEqual({ x: 1512 - 300 - 4, y: 41 })
    // A menu bar on the second display.
    expect(trayBubblePosition({ x: 3900, y: -200, width: 24, height: 25 }, TRAY_BUBBLE, [laptop, external])).toEqual({ x: 3762, y: -171 })
  })

  it('TC-CMP-TRAY-02: no position when the icon cannot be located (then Notification Center is used)', () => {
    expect(trayBubblePosition(undefined, TRAY_BUBBLE, [laptop])).toBeNull()
    expect(trayBubblePosition({ x: 0, y: 0, width: 0, height: 0 }, TRAY_BUBBLE, [laptop])).toBeNull()
    expect(trayBubblePosition({ x: -800, y: 0, width: 24, height: 24 }, TRAY_BUBBLE, [laptop])).toBeNull()
  })

  it('TC-CMP-TRAY-03: one line with the theme emoji, title and time left', () => {
    const now = Date.parse('2026-11-19T23:45:00Z')
    const card = { kind: 'event', title: 'Young Adult Bible Study', starts: Date.parse('2026-11-20T00:00:00Z') }
    expect(trayBubbleText('✝️ Young Adult Bible Study starts in 15 minutes.', card, now)).toBe('✝️ Young Adult Bible Study · in 15 min')
    expect(trayBubbleText('Lab starts in 90 minutes.', { kind: 'event', title: 'Lab', starts: now + 90 * 60_000 }, now)).toBe('🗓️ Lab · in 1 h 30 min')
    expect(trayBubbleText('⏰ HW 3 is due in 5 min.', { kind: 'task', title: 'HW 3', starts: now + 5 * 60_000 }, now)).toBe('⏰ HW 3 · due in 5 min')
    expect(trayBubbleText('🎉 Party starts now.', { kind: 'event', title: '🎉 Party', starts: now - 1000 }, now)).toBe('🎉 Party · now')
    expect(trayBubbleText('Exam in 45 min — 3 quick cards', { kind: 'prep', id: 'e', title: 'Exam', starts: now }, now)).toBe('Exam in 45 min — 3 quick cards')
    expect(trayBubbleText('Lab starts now.', undefined, now)).toBe('Lab starts now.')
    expect([...trayBubbleText('x', { kind: 'event', title: 'A'.repeat(200), starts: now + 60_000 }, now)].length).toBeLessThanOrEqual(75)
  })

  it('TC-CMP-TRAY-04: the same title and start minute shows once within a minute', () => {
    const allow = reminderDeduper()
    const starts = Date.parse('2026-11-20T15:00:00Z')
    const now = starts - 15 * 60_000
    const card = (id: string, title: string, at = starts) => ({ kind: 'event', id, title, starts: at })
    expect(allow('Calc starts in 15 minutes.', card('feed-1', 'Methods of Calculus'), now)).toBe(true)
    expect(allow('Calc starts in 15 minutes.', card('feed-2', ' methods  of calculus '), now + 2_000)).toBe(false)
    expect(allow('📚 Calc', card('feed-3', '📚 Methods of Calculus', starts + 20_000), now + 4_000)).toBe(false)
    expect(allow('Calc', card('feed-1', 'Methods of Calculus', starts + 3_600_000), now + 5_000)).toBe(true)
    expect(allow('Physics', card('p', 'Physics'), now + 6_000)).toBe(true)
    expect(allow('Calc starts in 15 minutes.', card('feed-2', 'Methods of Calculus'), now + 61_000)).toBe(true)
    expect(allow('Lab starts now.', undefined, now)).toBe(true)
    expect(allow('Lab  starts now.', undefined, now + 1)).toBe(false)
    expect(reminderKey('x', { kind: 'prep', title: 'Exam', starts })).not.toBe(reminderKey('x', { kind: 'event', title: 'Exam', starts }))
  })
})

it('keeps the deck bubble label and deduplicates only the same deck request', () => {
  const at = 1_000_000
  const deck = { kind: 'deck', id: 'deck-1', title: 'Midterm', starts: at }
  const message = 'New deck: Midterm'
  expect(trayBubbleText(message, deck, at)).toBe(message)
  expect(reminderKey(message, deck)).not.toBe(reminderKey(message, { ...deck, starts: at + 1 }))
  expect(reminderKey(message, deck)).not.toBe(reminderKey(message, { ...deck, id: 'deck-2' }))
})
