import { describe, expect, it } from 'vitest'

import { blocksNativeStoreKitPurchase } from './nativePurchaseEligibility'

describe('native StoreKit purchase eligibility', () => {
  it('allows Free accounts and existing App Store subscribers', () => {
    expect(blocksNativeStoreKitPurchase({ tier: 'free', provider: null })).toBe(false)
    expect(blocksNativeStoreKitPurchase({ tier: 'pro', provider: 'app_store' })).toBe(false)
  })

  it('allows developer accounts to exercise the purchase flow', () => {
    expect(blocksNativeStoreKitPurchase({ tier: 'dev', provider: 'admin' })).toBe(false)
    expect(blocksNativeStoreKitPurchase({ tier: 'DEV', provider: null })).toBe(false)
  })

  it('blocks every paid account managed by another provider', () => {
    expect(blocksNativeStoreKitPurchase({ tier: 'pro', provider: 'stripe' })).toBe(true)
    expect(blocksNativeStoreKitPurchase({ tier: 'max', provider: 'admin' })).toBe(true)
    expect(blocksNativeStoreKitPurchase({ tier: 'team_pro', provider: null })).toBe(true)
  })

  it('fails closed for an unknown tier', () => {
    expect(blocksNativeStoreKitPurchase({ tier: '', provider: null })).toBe(true)
    expect(blocksNativeStoreKitPurchase({ tier: 'future_plan', provider: 'stripe' })).toBe(true)
  })
})

