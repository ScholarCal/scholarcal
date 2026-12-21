import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { AppStoreConfigurationError } from '@/lib/billing/appStoreConfig'
import {
  AppStoreEntitlementError,
  buildVerifiedAppStoreEntitlement,
  selectLatestAppStoreEntitlements,
  type VerifiedAppStoreEntitlement,
} from '@/lib/billing/appStoreEntitlements'
import { persistAppStoreEntitlements, persistClaimedAppStorePurchase } from '@/lib/billing/appStorePersistence'
import {
  AppStoreVerificationError,
  getConfiguredAppStoreVerification,
  verifyAppStoreTransaction,
} from '@/lib/billing/appStoreVerifier'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BODY_BYTES = 256 * 1024
const SyncSchema = z.object({
  mode: z.enum(['purchase', 'restore', 'refresh']),
  signedTransactions: z.array(z.string().min(64).max(64 * 1024)).max(8),
  purchaseClaimToken: z.string().uuid().optional(),
  // Accepted temporarily for compatibility with older native builds, but
  // deliberately ignored. A client-reported environment or absent transaction
  // list is not authoritative subscription state.
  environmentHint: z.enum(['production', 'sandbox']).optional(),
}).superRefine((value, context) => {
  if (value.mode === 'purchase' && value.signedTransactions.length !== 1) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['signedTransactions'],
      message: 'A purchase must contain exactly one signed transaction',
    })
  }
  if (value.mode === 'purchase' && !value.purchaseClaimToken) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['purchaseClaimToken'],
      message: 'A purchase claim is required before presenting StoreKit',
    })
  }
})

async function readBody(request: Request) {
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) throw new Error('REQUEST_TOO_LARGE')
  return SyncSchema.safeParse(JSON.parse(raw))
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let parsed: ReturnType<typeof SyncSchema.safeParse>
  try {
    parsed = await readBody(request)
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === 'REQUEST_TOO_LARGE'
    return NextResponse.json({ error: tooLarge ? 'Request is too large' : 'Invalid JSON body' }, { status: tooLarge ? 413 : 400 })
  }
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid App Store sync request' }, { status: 400 })
  }

  try {
    const { config, verifiers } = getConfiguredAppStoreVerification()
    const uniqueTransactions = [...new Set(parsed.data.signedTransactions)]
    const entitlements: VerifiedAppStoreEntitlement[] = []

    for (const signedTransaction of uniqueTransactions) {
      const verified = await verifyAppStoreTransaction(signedTransaction, verifiers)
      entitlements.push(buildVerifiedAppStoreEntitlement(verified.payload, {
        environment: verified.environment,
        expectedUserId: auth.user.id,
        products: config.products,
        sandboxReviewUserIds: config.sandboxReviewUserIds,
      }))
    }

    const selectedEntitlements = selectLatestAppStoreEntitlements(entitlements)
    const db = createAdminClient() as any
    const result = parsed.data.mode === 'purchase' && parsed.data.purchaseClaimToken
      ? await persistClaimedAppStorePurchase(db, selectedEntitlements, {
          userId: auth.user.id,
          purchaseClaimToken: parsed.data.purchaseClaimToken,
        })
      : await persistAppStoreEntitlements(db, selectedEntitlements, {
          userId: auth.user.id,
          mode: parsed.data.mode,
        })

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    if (error instanceof AppStoreConfigurationError) {
      console.error('[billing/app-store/sync] StoreKit server is not configured:', error.message)
      return NextResponse.json({ error: 'App Store purchases are not configured' }, { status: 503 })
    }
    if (error instanceof AppStoreVerificationError) {
      return NextResponse.json({ error: 'Apple could not verify this transaction' }, { status: 400 })
    }
    if (error instanceof AppStoreEntitlementError) {
      const status = error.code === 'ACCOUNT_MISMATCH' ? 403 : 400
      return NextResponse.json({ error: error.message }, { status })
    }
    console.error('[billing/app-store/sync] failed:', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'Could not sync App Store subscription' }, { status: 500 })
  }
}
