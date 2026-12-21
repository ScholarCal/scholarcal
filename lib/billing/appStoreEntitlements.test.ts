import type { JWSTransactionDecodedPayload } from '@apple/app-store-server-library'
import { describe, expect, it } from 'vitest'
import type { AppStoreProduct } from './appStoreConfig'
import {
  AppStoreEntitlementError,
  buildVerifiedAppStoreEntitlement,
  selectLatestAppStoreEntitlements,
} from './appStoreEntitlements'

const USER_ID = '2f1df4a2-1669-4e34-92c2-587df648ef18'
const OTHER_USER_ID = '32f3fab8-6d93-4480-96dc-fd00f0b2b278'
const NOW = new Date('2026-07-15T12:00:00.000Z')
const products = new Map<string, AppStoreProduct>([
  ['com.scholarcal.pro.monthly', {
    productId: 'com.scholarcal.pro.monthly',
    planKey: 'pro_monthly',
    tier: 'pro',
  }],
])

function transaction(overrides: Partial<JWSTransactionDecodedPayload> = {}): JWSTransactionDecodedPayload {
  return {
    environment: 'Production',
    type: 'Auto-Renewable Subscription',
    appAccountToken: USER_ID,
    originalTransactionId: '100000000001',
    transactionId: '100000000002',
    productId: 'com.scholarcal.pro.monthly',
    purchaseDate: Date.parse('2026-07-01T12:00:00.000Z'),
    expiresDate: Date.parse('2026-08-01T12:00:00.000Z'),
    signedDate: Date.parse('2026-07-01T12:00:01.000Z'),
    ...overrides,
  }
}

function build(overrides: Partial<JWSTransactionDecodedPayload> = {}, context: Record<string, unknown> = {}) {
  return buildVerifiedAppStoreEntitlement(transaction(overrides), {
    environment: 'production',
    expectedUserId: USER_ID,
    products,
    now: NOW,
    ...context,
  })
}

describe('buildVerifiedAppStoreEntitlement', () => {
  it('maps only a verified, account-bound product to the shared plan key', () => {
    const entitlement = build()
    expect(entitlement).toMatchObject({
      userId: USER_ID,
      environment: 'production',
      productKey: 'pro_monthly',
      billingTier: 'pro',
      status: 'active',
      originalTransactionId: '100000000001',
    })
  })

  it('rejects a valid Apple transaction that belongs to another ScholarCal user', () => {
    expect(() => build({ appAccountToken: OTHER_USER_ID })).toThrowError(AppStoreEntitlementError)
    try {
      build({ appAccountToken: OTHER_USER_ID })
    } catch (error) {
      expect((error as AppStoreEntitlementError).code).toBe('ACCOUNT_MISMATCH')
    }
  })

  it('rejects products that are not in the server-side plan catalog', () => {
    expect(() => build({ productId: 'com.scholarcal.fake.max' })).toThrow(/not recognized/)
  })

  it('does not grant consumables or a transaction from another environment', () => {
    expect(() => build({ type: 'Consumable' })).toThrow(/auto-renewable/)
    expect(() => build({ environment: 'Sandbox' })).toThrow(/environment/)
  })

  it('projects only an account-bound, allowlisted sandbox review purchase onto a finite production row', () => {
    const entitlement = build({ environment: 'Sandbox' }, {
      environment: 'sandbox',
      sandboxReviewUserIds: new Set([USER_ID]),
    })
    expect(entitlement).toMatchObject({
      userId: USER_ID,
      environment: 'production',
      currentPeriodEnd: '2026-08-01T12:00:00.000Z',
      metadata: {
        apple_source_environment: 'sandbox',
        sandbox_review_entitlement: true,
        sandbox_review_source_environment: 'sandbox',
        sandbox_review_policy: 'exact_user_allowlist',
      },
    })
  })

  it('keeps every non-allowlisted sandbox purchase non-entitling', () => {
    const entitlement = build({ environment: 'Sandbox' }, {
      environment: 'sandbox',
      sandboxReviewUserIds: new Set([OTHER_USER_ID]),
    })
    expect(entitlement.environment).toBe('sandbox')
    expect(entitlement.metadata).not.toHaveProperty('sandbox_review_entitlement')
  })

  it('checks the signed account binding before applying the sandbox review exception', () => {
    expect(() => build({
      environment: 'Sandbox',
      appAccountToken: OTHER_USER_ID,
    }, {
      environment: 'sandbox',
      sandboxReviewUserIds: new Set([USER_ID]),
    })).toThrow(/different ScholarCal account/)
  })

  it('maps a signed billing-grace notification to a bounded grace entitlement', () => {
    const graceEnds = Date.parse('2026-07-20T12:00:00.000Z')
    const entitlement = build({ expiresDate: Date.parse('2026-07-14T12:00:00.000Z') }, {
      notificationType: 'DID_FAIL_TO_RENEW',
      notificationSubtype: 'GRACE_PERIOD',
      notificationSignedDate: Date.parse('2026-07-15T11:00:00.000Z'),
      renewalInfo: {
        appAccountToken: USER_ID,
        originalTransactionId: '100000000001',
        gracePeriodExpiresDate: graceEnds,
        autoRenewStatus: 1,
      },
    })
    expect(entitlement.status).toBe('grace_period')
    expect(entitlement.gracePeriodEnd).toBe(new Date(graceEnds).toISOString())
  })

  it('revokes refunds and records disabled auto-renew without trusting a client flag', () => {
    const entitlement = build({}, {
      notificationType: 'REFUND',
      notificationSignedDate: Date.parse('2026-07-15T11:00:00.000Z'),
      renewalInfo: {
        appAccountToken: USER_ID,
        originalTransactionId: '100000000001',
        autoRenewStatus: 0,
      },
    })
    expect(entitlement.status).toBe('revoked')
    expect(entitlement.cancelAtPeriodEnd).toBe(true)
  })

  it('reinstates a current subscription when Apple reverses its refund', () => {
    const entitlement = build({
      revocationDate: Date.parse('2026-07-10T12:00:00.000Z'),
    }, {
      notificationType: 'REFUND_REVERSED',
      notificationSignedDate: Date.parse('2026-07-15T11:00:00.000Z'),
    })
    expect(entitlement.status).toBe('active')
  })
})

describe('selectLatestAppStoreEntitlements', () => {
  it('keeps the newest paid period for each original transaction', () => {
    const older = build()
    const newer = build({
      transactionId: '100000000003',
      purchaseDate: Date.parse('2026-08-01T12:00:00.000Z'),
      expiresDate: Date.parse('2026-09-01T12:00:00.000Z'),
      signedDate: Date.parse('2026-08-01T12:00:01.000Z'),
    })
    expect(selectLatestAppStoreEntitlements([newer, older])).toEqual([newer])
  })
})
