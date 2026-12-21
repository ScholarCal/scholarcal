import { describe, expect, it } from 'vitest'

import { isVideoSummariesEnabledOnServer } from './featureFlags'

describe('isVideoSummariesEnabledOnServer (MTG-018)', () => {
  it('TC-VID-FLAG-01: is off by default', () => {
    expect(isVideoSummariesEnabledOnServer({})).toBe(false)
  })

  it('TC-VID-FLAG-02: follows NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES when the server flag is unset', () => {
    expect(isVideoSummariesEnabledOnServer({ NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES: 'true' })).toBe(true)
  })

  it('TC-VID-FLAG-03: FEATURE_VIDEO_SUMMARIES wins in both directions, so it can be toggled without a rebuild', () => {
    expect(isVideoSummariesEnabledOnServer({ FEATURE_VIDEO_SUMMARIES: 'on', NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES: 'false' })).toBe(true)
    expect(isVideoSummariesEnabledOnServer({ FEATURE_VIDEO_SUMMARIES: 'false', NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES: 'true' })).toBe(false)
  })
})
