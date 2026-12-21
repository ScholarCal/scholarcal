import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('PR2 meetings shell wiring', () => {
  it('TC-MTG-SHELL-01: Sidebar keeps one primary Meetings link without duplicate feature cards', () => {
    const file = fs.readFileSync(path.resolve(__dirname, 'Sidebar.tsx'), 'utf8')

    expect(file.match(/label: 'Meetings'/g)).toHaveLength(1)
    expect(file).toContain("href: '/meetings'")
    expect(file).not.toContain('Meeting recordings and AI notes will appear here.')
    expect(file).not.toContain('Study Tracker')
  })

  it('TC-MTG-SHELL-02: Dashboard no longer has inline Record button (moved to /meetings)', () => {
    const file = fs.readFileSync(
      path.resolve(__dirname, '../../app/(app)/dashboard/page.tsx'),
      'utf8',
    )

    // Record button was removed from dashboard top bar — meetings page owns recording now
    expect(file).not.toContain('handleStartMeetingRecording')
  })
})
