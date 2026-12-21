import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('SCUX-10 dialog accessibility descriptions', () => {
  it('NewEventModal includes DialogDescription', () => {
    const file = fs.readFileSync(path.resolve(__dirname, 'calendar/NewEventModal.tsx'), 'utf8')
    expect(file).toContain('DialogDescription')
    expect(file).toContain('Add an event to your schedule')
  })

  it('EventDetailsDialog includes DialogDescription', () => {
    const file = fs.readFileSync(path.resolve(__dirname, 'EventDetailsDialog.tsx'), 'utf8')
    expect(file).toContain('DialogDescription')
    expect(file).toContain('Review event timing, course context, and details.')
  })
})
