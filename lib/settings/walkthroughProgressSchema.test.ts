import { describe, expect, it } from 'vitest'
import { patchSettingsSchema } from './schema'
import { WalkthroughProgress } from '@/lib/onboarding/walkthrough/WalkthroughProgress'
import { FEATURE_TOUR_STEPS, WALKTHROUGH_STEPS } from '@/lib/onboarding/walkthrough/steps'

const env = { notificationsSupported: true, contactPickerSupported: false, isNative: false }

describe('PATCH /api/settings walkthrough_progress', () => {
  it('TC-WT-20: accepts every bookmark the intro can produce, start to finish', () => {
    let progress = WalkthroughProgress.start(WALKTHROUGH_STEPS, env)
    while (!progress.isFinished) {
      const parsed = patchSettingsSchema.safeParse({ walkthrough_progress: progress.toJSON() })
      expect(parsed.success, JSON.stringify(parsed.error?.flatten())).toBe(true)
      progress = progress.complete()
    }
    expect(patchSettingsSchema.safeParse({ walkthrough_progress: progress.toJSON() }).success).toBe(true)
  })

  it('TC-WT-28: every feature-tour bookmark fits the stored shape too', () => {
    let progress = WalkthroughProgress.start(FEATURE_TOUR_STEPS, { ...env, inboxBeta: true, videoSummaries: true })
    while (!progress.isFinished) {
      expect(patchSettingsSchema.safeParse({ walkthrough_progress: progress.toJSON() }).success).toBe(true)
      progress = progress.complete()
    }
  })
})
