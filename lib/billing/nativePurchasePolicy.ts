export type PurchaseRuntime = {
  isNative: boolean
  platform: 'ios' | 'android' | 'web' | string
}

/** External Stripe/crypto purchase controls are not offered in the iOS app. */
export function shouldShowExternalPurchaseUi(runtime: PurchaseRuntime): boolean {
  return !(runtime.isNative && runtime.platform === 'ios')
}
