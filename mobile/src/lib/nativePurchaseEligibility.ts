export type ProviderNeutralPurchaseState = {
  tier: string
  provider: string | null
}

/**
 * Only an exact Free tier or an existing App Store subscriber may purchase.
 * Developer accounts are the exception: their admin-granted access exists for
 * testing, so they may exercise the full StoreKit purchase flow.
 */
export function blocksNativeStoreKitPurchase(state: ProviderNeutralPurchaseState): boolean {
  const tier = state.tier.trim().toLowerCase()
  if (tier === 'dev') return false
  return tier !== 'free' && state.provider !== 'app_store'
}

