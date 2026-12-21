import { describe, expect, it } from 'vitest'
import { shouldShowExternalPurchaseUi } from './nativePurchasePolicy'

describe('shouldShowExternalPurchaseUi', () => {
  it('hides Stripe and crypto purchase UI in the native iOS app', () => {
    expect(shouldShowExternalPurchaseUi({ isNative: true, platform: 'ios' })).toBe(false)
  })

  it('keeps external purchase UI on the website and non-iOS native builds', () => {
    expect(shouldShowExternalPurchaseUi({ isNative: false, platform: 'ios' })).toBe(true)
    expect(shouldShowExternalPurchaseUi({ isNative: true, platform: 'android' })).toBe(true)
    expect(shouldShowExternalPurchaseUi({ isNative: false, platform: 'web' })).toBe(true)
  })
})
