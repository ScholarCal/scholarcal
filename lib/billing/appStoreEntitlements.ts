import type {
  JWSRenewalInfoDecodedPayload,
  JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library'
import type {
  AppStoreBillingEnvironment,
  AppStoreProduct,
} from './appStoreConfig'

export type AppStoreEntitlementStatus = 'active' | 'grace_period' | 'expired' | 'revoked'

export type AppStoreEntitlementContext = {
  environment: AppStoreBillingEnvironment
  expectedUserId: string
  products: ReadonlyMap<string, AppStoreProduct>
  sandboxReviewUserIds?: ReadonlySet<string>
  now?: Date
  notificationType?: string
  notificationSubtype?: string
  notificationSignedDate?: number
  renewalInfo?: JWSRenewalInfoDecodedPayload | null
}

export type VerifiedAppStoreEntitlement = {
  userId: string
  environment: AppStoreBillingEnvironment
  originalTransactionId: string
  transactionId: string
  productId: string
  productKey: AppStoreProduct['planKey']
  billingTier: AppStoreProduct['tier']
  status: AppStoreEntitlementStatus
  currentPeriodStart: string
  currentPeriodEnd: string
  gracePeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  sourceSignedAt: string
  metadata: Record<string, string | number | boolean | null>
}

export type AppStoreEntitlementErrorCode =
  | 'INVALID_TRANSACTION'
  | 'ACCOUNT_MISMATCH'
  | 'UNKNOWN_PRODUCT'
  | 'INVALID_ENVIRONMENT'

export class AppStoreEntitlementError extends Error {
  constructor(public readonly code: AppStoreEntitlementErrorCode, message: string) {
    super(message)
    this.name = 'AppStoreEntitlementError'
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TERMINAL_NOTIFICATION_TYPES = new Set(['EXPIRED', 'GRACE_PERIOD_EXPIRED'])
const REVOKED_NOTIFICATION_TYPES = new Set(['REFUND', 'REVOKE'])

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new AppStoreEntitlementError('INVALID_TRANSACTION', `Verified transaction is missing ${field}`)
  }
  return value
}

function requireTimestamp(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new AppStoreEntitlementError('INVALID_TRANSACTION', `Verified transaction is missing ${field}`)
  }
  return value
}

function iso(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) {
    throw new AppStoreEntitlementError('INVALID_TRANSACTION', 'Verified transaction contains an invalid date')
  }
  return date.toISOString()
}

function expectedAppleEnvironment(environment: AppStoreBillingEnvironment): string {
  return environment === 'production' ? 'Production' : 'Sandbox'
}

function normalizeUuid(value: string): string {
  return value.toLowerCase()
}

function validateAccountBinding(
  transaction: JWSTransactionDecodedPayload,
  renewalInfo: JWSRenewalInfoDecodedPayload | null | undefined,
  expectedUserId: string,
) {
  if (!UUID_PATTERN.test(expectedUserId)) {
    throw new AppStoreEntitlementError('ACCOUNT_MISMATCH', 'Authenticated account ID is not a UUID')
  }
  const transactionToken = requireString(transaction.appAccountToken, 'appAccountToken')
  if (!UUID_PATTERN.test(transactionToken) || normalizeUuid(transactionToken) !== normalizeUuid(expectedUserId)) {
    throw new AppStoreEntitlementError('ACCOUNT_MISMATCH', 'Transaction belongs to a different ScholarCal account')
  }
  if (renewalInfo?.appAccountToken) {
    if (!UUID_PATTERN.test(renewalInfo.appAccountToken)
      || normalizeUuid(renewalInfo.appAccountToken) !== normalizeUuid(expectedUserId)) {
      throw new AppStoreEntitlementError('ACCOUNT_MISMATCH', 'Renewal belongs to a different ScholarCal account')
    }
  }
}

function resolveStatus(
  transaction: JWSTransactionDecodedPayload,
  context: AppStoreEntitlementContext,
  expiresDate: number,
): { status: AppStoreEntitlementStatus; gracePeriodEnd: string | null } {
  const now = (context.now ?? new Date()).getTime()
  const notificationType = context.notificationType ?? ''

  // Apple explicitly requires reinstating access for REFUND_REVERSED. The
  // newer signed snapshot wins even if the transaction still carries the
  // earlier refund's revocation metadata.
  if (notificationType !== 'REFUND_REVERSED'
    && (transaction.revocationDate || REVOKED_NOTIFICATION_TYPES.has(notificationType))) {
    return { status: 'revoked', gracePeriodEnd: null }
  }
  if (transaction.isUpgraded || TERMINAL_NOTIFICATION_TYPES.has(notificationType)) {
    return { status: 'expired', gracePeriodEnd: null }
  }

  const gracePeriodExpiresDate = context.renewalInfo?.gracePeriodExpiresDate
  if (typeof gracePeriodExpiresDate === 'number'
    && gracePeriodExpiresDate > now
    && (context.notificationSubtype === 'GRACE_PERIOD' || notificationType === 'DID_FAIL_TO_RENEW')) {
    return { status: 'grace_period', gracePeriodEnd: iso(gracePeriodExpiresDate) }
  }

  return expiresDate > now
    ? { status: 'active', gracePeriodEnd: null }
    : { status: 'expired', gracePeriodEnd: null }
}

export function buildVerifiedAppStoreEntitlement(
  transaction: JWSTransactionDecodedPayload,
  context: AppStoreEntitlementContext,
): VerifiedAppStoreEntitlement {
  if (transaction.environment !== expectedAppleEnvironment(context.environment)) {
    throw new AppStoreEntitlementError('INVALID_ENVIRONMENT', 'Transaction environment does not match its verifier')
  }
  if (transaction.type !== 'Auto-Renewable Subscription') {
    throw new AppStoreEntitlementError('INVALID_TRANSACTION', 'Only auto-renewable subscriptions grant access')
  }

  validateAccountBinding(transaction, context.renewalInfo, context.expectedUserId)

  const originalTransactionId = requireString(transaction.originalTransactionId, 'originalTransactionId')
  const transactionId = requireString(transaction.transactionId, 'transactionId')
  const productId = requireString(transaction.productId, 'productId')
  const product = context.products.get(productId)
  if (!product) throw new AppStoreEntitlementError('UNKNOWN_PRODUCT', 'Transaction product is not recognized')

  if (context.renewalInfo?.originalTransactionId
    && context.renewalInfo.originalTransactionId !== originalTransactionId) {
    throw new AppStoreEntitlementError('INVALID_TRANSACTION', 'Renewal and transaction identifiers do not match')
  }

  const purchaseDate = requireTimestamp(transaction.purchaseDate, 'purchaseDate')
  const expiresDate = requireTimestamp(transaction.expiresDate, 'expiresDate')
  const sourceSignedDate = requireTimestamp(
    context.notificationSignedDate ?? transaction.signedDate,
    'signedDate',
  )
  const resolvedStatus = resolveStatus(transaction, context, expiresDate)
  // App Review must use Apple's sandbox even when reviewing the production
  // binary. Only a verified transaction bound to an exact, server-configured
  // synthetic account is projected onto the production entitlement plane.
  // The Apple-signed period remains finite and every row carries an audit
  // marker. All other sandbox transactions remain sandbox-only.
  const isSandboxReviewEntitlement = context.environment === 'sandbox'
    && context.sandboxReviewUserIds?.has(normalizeUuid(context.expectedUserId)) === true
  const persistedEnvironment: AppStoreBillingEnvironment = isSandboxReviewEntitlement
    ? 'production'
    : context.environment

  return {
    userId: normalizeUuid(context.expectedUserId),
    environment: persistedEnvironment,
    originalTransactionId,
    transactionId,
    productId,
    productKey: product.planKey,
    billingTier: product.tier,
    status: resolvedStatus.status,
    currentPeriodStart: iso(purchaseDate),
    currentPeriodEnd: iso(expiresDate),
    gracePeriodEnd: resolvedStatus.gracePeriodEnd,
    cancelAtPeriodEnd: context.renewalInfo?.autoRenewStatus === 0,
    sourceSignedAt: iso(sourceSignedDate),
    metadata: {
      transaction_id: transactionId,
      product_id: productId,
      storefront: transaction.storefront ?? null,
      apple_source_environment: context.environment,
      notification_type: context.notificationType ?? null,
      notification_subtype: context.notificationSubtype ?? null,
      ...(isSandboxReviewEntitlement ? {
        sandbox_review_entitlement: true,
        sandbox_review_source_environment: 'sandbox',
        sandbox_review_policy: 'exact_user_allowlist',
      } : {}),
    },
  }
}

export function selectLatestAppStoreEntitlements(
  entitlements: VerifiedAppStoreEntitlement[],
): VerifiedAppStoreEntitlement[] {
  const latest = new Map<string, VerifiedAppStoreEntitlement>()
  for (const entitlement of entitlements) {
    const key = `${entitlement.environment}:${entitlement.originalTransactionId}`
    const existing = latest.get(key)
    if (!existing) {
      latest.set(key, entitlement)
      continue
    }
    const periodDifference = Date.parse(entitlement.currentPeriodEnd) - Date.parse(existing.currentPeriodEnd)
    const signedDifference = Date.parse(entitlement.sourceSignedAt) - Date.parse(existing.sourceSignedAt)
    if (periodDifference > 0 || (periodDifference === 0 && signedDifference > 0)) {
      latest.set(key, entitlement)
    }
  }
  return [...latest.values()]
}
