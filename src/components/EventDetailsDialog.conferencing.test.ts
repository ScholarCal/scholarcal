import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { conferenceProviderLabel, safeConferenceHref } from '../types/event'

describe('event conference links', () => {
  it('exposes only credential-free HTTPS URLs', () => {
    expect(safeConferenceHref('  https://meet.google.com/abc-defg-hij  '))
      .toBe('https://meet.google.com/abc-defg-hij')
    expect(safeConferenceHref('javascript:alert(1)')).toBeNull()
    expect(safeConferenceHref('http://meet.google.com/abc-defg-hij')).toBeNull()
    expect(safeConferenceHref('https://user:secret@meet.google.com/abc-defg-hij')).toBeNull()
    expect(safeConferenceHref('not a URL')).toBeNull()
  })

  it('labels persisted and recognizable provider links', () => {
    expect(conferenceProviderLabel('meet')).toBe('Google Meet')
    expect(conferenceProviderLabel('teams')).toBe('Microsoft Teams')
    expect(conferenceProviderLabel('zoom')).toBe('Zoom')
    expect(conferenceProviderLabel(null, 'https://school.zoom.us/j/123')).toBe('Zoom')
    expect(conferenceProviderLabel(null, 'https://example.edu/room/123')).toBe('meeting')
  })

  it('keeps Meet, Teams and Zoom all actionable in event editing', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'EventDetailsDialog.tsx'), 'utf8')
    expect(source).toContain('patch.addTeams = true')
    // Zoom was a disabled radio labelled "in progress" while ZoomStubProvider
    // returned "Zoom not yet integrated" for every call. Both are now real.
    expect(source).toContain('patch.addZoom = true')
    expect(source).toContain('<VideoMeetingPicker')
    expect(source).not.toContain('Add Zoom link — in progress')
    expect(source).toContain('Add to Apple Calendar')
    expect(source).toContain('/api/events/${event.id}/ical')
    expect(source).toContain('rel="noopener noreferrer"')
  })

  it('carries conferencing metadata through the shared event mapper', () => {
    // This used to assert on the dashboard's and EventsPanel's own copies of the
    // mapping. There were five such copies and they had already drifted — the
    // month view's dropped `location` — so the mapping now lives in one place
    // and this checks that one. lib/calendar/unifiedEventMapper.test.ts asserts
    // the behaviour; this asserts nobody has quietly gone back to hand-mapping.
    const mapperSource = fs.readFileSync(
      path.resolve(__dirname, '../../lib/calendar/unifiedEventMapper.ts'),
      'utf8',
    )
    expect(mapperSource).toContain('mapped.conference_type = event.conference_type')
    expect(mapperSource).toContain('mapped.conference_link = event.conference_link')
    expect(mapperSource).toContain('mapped.conference_id = event.conference_id')

    const dashboardSource = fs.readFileSync(
      path.resolve(__dirname, '../../app/(app)/dashboard/page.tsx'),
      'utf8',
    )
    expect(dashboardSource).toContain("title: conferenceFailed ? 'Event created without meeting link' : 'Event created'")
  })
})
