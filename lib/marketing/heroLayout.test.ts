import { describe, expect, it } from 'vitest'

import {
  HERO_CONTAINER_CLASSES,
  HERO_VISUAL_CTA_BUTTON_CLASSES,
  HERO_VISUAL_CTA_CLASSES,
} from './heroLayout'

describe('marketing hero layout', () => {
  it('TC-REPORT-UI-02: keeps hero copy and calls to action away from small-screen edges', () => {
    expect(HERO_CONTAINER_CLASSES.split(/\s+/)).toContain('px-6')
    expect(HERO_VISUAL_CTA_CLASSES.split(/\s+/)).toContain('flex-col')
    expect(HERO_VISUAL_CTA_CLASSES.split(/\s+/)).toContain('items-stretch')
    expect(HERO_VISUAL_CTA_BUTTON_CLASSES.split(/\s+/)).toContain('w-full')
  })

  it('returns visual calls to action to the copy edge on large screens', () => {
    expect(HERO_VISUAL_CTA_CLASSES.split(/\s+/)).toContain('lg:justify-start')
    expect(HERO_VISUAL_CTA_BUTTON_CLASSES.split(/\s+/)).toContain('sm:w-auto')
  })
})
