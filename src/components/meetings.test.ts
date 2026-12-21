import { describe, expect, it } from 'vitest'
import {
  getMeetingStatusBadge,
  getVisibleMeetingSections,
  isMeetingsFeatureEnabled,
} from './meetings'

describe('Meetings UI helpers', () => {
  it('TC-MTG-UI-01: maps statuses to badge labels and variants', () => {
    expect(getMeetingStatusBadge('recording')).toEqual({ label: 'Recording', variant: 'destructive' })
    expect(getMeetingStatusBadge('processing')).toEqual({ label: 'Processing', variant: 'secondary' })
    expect(getMeetingStatusBadge('completed')).toEqual({ label: 'Completed', variant: 'default' })
    expect(getMeetingStatusBadge('failed')).toEqual({ label: 'Failed', variant: 'outline' })
  })

  it('TC-MTG-UI-02: summary sections show only when content exists', () => {
    expect(getVisibleMeetingSections({ summary: 'text', recommendations: [], actionItems: [] })).toEqual({
      summary: true,
      recommendations: false,
      actionItems: false,
    })

    expect(getVisibleMeetingSections({ summary: '', recommendations: [{ id: 'r1' }], actionItems: [{ id: 'a1' }] })).toEqual({
      summary: false,
      recommendations: true,
      actionItems: true,
    })
  })

  it('TC-MTG-UI-03: feature-flag helper falls back safely to disabled', () => {
    expect(isMeetingsFeatureEnabled(undefined)).toBe(false)
    expect(isMeetingsFeatureEnabled('false')).toBe(false)
    expect(isMeetingsFeatureEnabled('on')).toBe(true)
  })
})
