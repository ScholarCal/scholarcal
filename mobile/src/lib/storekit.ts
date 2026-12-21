import { Capacitor } from '@capacitor/core'
import {
  ScholarCalStoreKit,
  type StoreKitProduct,
  type StoreKitPurchaseResult,
  type StoreKitSignedTransaction,
} from '@scholarcal/capacitor-storekit'
import { apiJson, postJson } from './api'
import { supabase } from './auth'

export type NativeSubscriptionPlan = 'pro_monthly' | 'pro_annual' | 'max_monthly' | 'max_annual'

export class NativePurchaseSyncError extends Error {
  readonly purchaseCommitted = true

  constructor(cause: unknown) {
    super(cause instanceof Error
      ? `Your App Store purchase completed, but ScholarCal could not sync it yet: ${cause.message}`
      : 'Your App Store purchase completed, but ScholarCal could not sync it yet.')
    this.name = 'NativePurchaseSyncError'
  }
}

const PRODUCT_IDS: Record<NativeSubscriptionPlan, string> = {
  pro_monthly: import.meta.env.VITE_APPLE_IAP_PRO_MONTHLY || '',
  pro_annual: import.meta.env.VITE_APPLE_IAP_PRO_ANNUAL || '',
  max_monthly: import.meta.env.VITE_APPLE_IAP_MAX_MONTHLY || '',
  max_annual: import.meta.env.VITE_APPLE_IAP_MAX_ANNUAL || '',
}

export function nativeProductIdForPlan(plan: NativeSubscriptionPlan): string {
  return PRODUCT_IDS[plan]
}

type AppStoreSyncResponse = {
  tier: string
  subscriptions: Array<{
    environment: string
    product_key: string
    billing_tier: string
    status: string
    current_period_end: string | null
    grace_period_end: string | null
    cancel_at_period_end: boolean
  }>
}

type PurchaseClaim = {
  claim_token: string
  expires_at: string
}

function assertStoreKitAvailable() {
  if (Capacitor.getPlatform() !== 'ios') {
    throw new Error('App Store purchases are available in the iPhone and iPad app.')
  }
}

function configuredProductIds(): string[] {
  const values = Object.values(PRODUCT_IDS).filter(Boolean)
  if (values.length !== 4 || new Set(values).size !== 4) {
    throw new Error('App Store subscription product IDs are not configured in this build.')
  }
  return values
}

async function currentUserId(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.user.id) throw new Error('Please sign in before managing a subscription.')
  return session.user.id
}

async function syncSignedTransactions(
  transactions: StoreKitSignedTransaction[],
  mode: 'purchase' | 'restore' | 'refresh',
  purchaseClaimToken?: string,
): Promise<AppStoreSyncResponse> {
  const result = await postJson<AppStoreSyncResponse>('/api/billing/app-store/sync', {
    mode,
    signedTransactions: transactions.map((transaction) => transaction.signedTransaction),
    ...(purchaseClaimToken ? { purchaseClaimToken } : {}),
  })

  // A failed server request intentionally leaves the transaction unfinished,
  // allowing StoreKit to deliver it again on the next app launch.
  await Promise.all(transactions.map((transaction) =>
    ScholarCalStoreKit.finishTransaction({ transactionId: transaction.transactionId }),
  ))
  return result
}

export async function getNativeSubscriptionProducts(): Promise<StoreKitProduct[]> {
  assertStoreKitAvailable()
  const { products } = await ScholarCalStoreKit.getProducts({ productIds: configuredProductIds() })
  return products
}

export async function claimNativeSubscriptionPurchase(plan: NativeSubscriptionPlan): Promise<PurchaseClaim> {
  assertStoreKitAvailable()
  configuredProductIds()
  await currentUserId()
  return postJson<PurchaseClaim>('/api/billing/purchase-claim', {
    provider: 'app_store',
    plan_key: plan,
  })
}

export async function markNativeSubscriptionPurchasePending(claimToken: string): Promise<void> {
  await apiJson('/api/billing/purchase-claim', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ claim_token: claimToken }),
  })
}

export async function purchaseNativeSubscription(
  plan: NativeSubscriptionPlan,
  purchaseClaimToken: string,
): Promise<StoreKitPurchaseResult & { entitlement?: AppStoreSyncResponse }> {
  assertStoreKitAvailable()
  configuredProductIds()
  if (!purchaseClaimToken) throw new Error('A purchase claim is required before opening StoreKit.')
  const appAccountToken = await currentUserId()
  const result = await ScholarCalStoreKit.purchase({
    productId: PRODUCT_IDS[plan],
    appAccountToken,
  })
  if (result.status !== 'purchased') return result
  if (!result.transaction) {
    // A successful sheet without the signed transaction is not safe to treat
    // as active or release: Apple may already have committed the purchase.
    throw new NativePurchaseSyncError('The App Store did not return a signed transaction for reconciliation.')
  }
  let synced: AppStoreSyncResponse
  try {
    synced = await syncSignedTransactions(
      [result.transaction],
      'purchase',
      purchaseClaimToken,
    )
  } catch (cause) {
    // The App Store may already have charged the account. Keep the server claim
    // and unfinished transaction so reconciliation cannot overlap with Stripe.
    throw new NativePurchaseSyncError(cause)
  }
  return { ...result, entitlement: synced }
}

export async function restoreNativeSubscriptions() {
  assertStoreKitAvailable()
  await currentUserId()
  const restored = await ScholarCalStoreKit.restore({ productIds: configuredProductIds() })
  return syncSignedTransactions(restored.transactions, 'restore')
}

export async function refreshNativeSubscriptions() {
  assertStoreKitAvailable()
  await currentUserId()
  const current = await ScholarCalStoreKit.currentEntitlements({ productIds: configuredProductIds() })
  return syncSignedTransactions(current.transactions, 'refresh')
}

export async function manageNativeSubscriptions() {
  assertStoreKitAvailable()
  return ScholarCalStoreKit.manageSubscriptions()
}

export async function observeNativeSubscriptionUpdates(
  onSynced?: (entitlement: AppStoreSyncResponse) => void,
  onError?: (error: Error) => void,
) {
  assertStoreKitAvailable()
  return ScholarCalStoreKit.addListener('transactionUpdate', (transaction) => {
    // Renewals and recovered transactions are verified refreshes; only the
    // user-initiated purchase sheet uses a one-time commerce claim.
    void syncSignedTransactions([transaction], 'refresh')
      .then((entitlement) => onSynced?.(entitlement))
      .catch((cause) => onError?.(cause instanceof Error ? cause : new Error('Unable to sync App Store transaction.')))
  })
}
