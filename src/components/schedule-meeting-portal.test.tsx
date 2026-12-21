import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = fs.readFileSync(
  path.resolve(__dirname, 'meetings/ScheduleMeetingPortal.tsx'),
  'utf8',
)

describe('ScheduleMeetingPortal', () => {
  it('keeps the Meetings-tab scheduling button available', () => {
    expect(source).toContain('>Schedule meeting</Button>')
    const meetingsPage = fs.readFileSync(
      path.resolve(__dirname, '../../app/(app)/meetings/page.tsx'),
      'utf8',
    )
    expect(meetingsPage).toContain('<ScheduleMeetingPortal />')
  })

  it('offers Meet and Teams while keeping Zoom visibly in progress', () => {
    expect(source).toContain('<option value="google">Google Meet</option>')
    expect(source).toContain('<option value="microsoft">Microsoft Teams</option>')
    expect(source).toContain('<option disabled>Zoom (in progress)</option>')
    expect(source).not.toContain('<option value="zoom">')
  })
})
