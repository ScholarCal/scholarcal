'use client'

import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { shouldShowExternalPurchaseUi } from '../../lib/billing/nativePurchasePolicy'

export type PurchaseUiState = {
  ready: boolean
  externalPurchaseUiVisible: boolean
  isNativeIos: boolean
}

/**
 * Starts closed so Stripe controls cannot flash during native iOS hydration.
 */
export function usePurchaseUiState(): PurchaseUiState {
  const [state, setState] = useState<PurchaseUiState>({
    ready: false,
    externalPurchaseUiVisible: false,
    isNativeIos: false,
  })

  useEffect(() => {
    const runtime = {
      isNative: Capacitor.isNativePlatform(),
      platform: Capacitor.getPlatform(),
    }
    setState({
      ready: true,
      externalPurchaseUiVisible: shouldShowExternalPurchaseUi(runtime),
      isNativeIos: runtime.isNative && runtime.platform === 'ios',
    })
  }, [])

  return state
}

/**
 * Defaults closed during hydration so an external checkout control never
 * flashes inside the native iOS shell before Capacitor is detected.
 */
export function useExternalPurchaseUi(): boolean {
  return usePurchaseUiState().externalPurchaseUiVisible
}
