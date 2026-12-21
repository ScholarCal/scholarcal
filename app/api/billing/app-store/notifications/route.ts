import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { AppStoreConfigurationError } from '@/lib/billing/appStoreConfig'
import {
  AppStoreEntitlementError,
  buildVerifiedAppStoreEntitlement,
  type VerifiedAppStoreEntitlement,
} from '@/lib/billing/appStoreEntitlements'
import { persistAppStoreEntitlements } from '@/lib/billing/appStorePersistence'
import {
  AppStoreVerificationError,
  getConfiguredAppStoreVerification,
  verifyAppStoreNotification,
} from '@/lib/billing/appStoreVerifier'
import { existingWebhookClaimState } from '@/lib/billing/webhookClaims'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BODY_BYTES = 512 * 1024
const NotificationSchema = z.object({ signedPayload: z.string().min(64).max(480 * 1024) }).strict()

type WebhookClaimResult = 'claimed' | 'processed' | 'busy'

async function claimEvent(db: any, eventId: string, eventType: string): Promise<WebhookClaimResult> {
  const now = new Date().toISOString()
  const { error } = await db.from('billing_webhook_events').insert({
    provider: 'app_store',
    event_id: eventId,
    event_type: eventType,
    status: 'processing',
    updated_at: now,
  })
  if (!error) return 'claimed'
  if (error.code !== '23505') throw new Error(`Could not claim App Store event: ${error.message}`)

  const { data: existing, error: readError } = await db
    .from('billing_webhook_events')
    .select('id,status,updated_at')
    .eq('provider', 'app_store')
    .eq('event_id', eventId)
    .maybeSingle()
  if (readError || !existing) throw new Error(readError?.message ?? 'Could not read App Store event claim')
  const existingState = existingWebhookClaimState(existing)
  if (existingState === 'processed') return 'processed'
  if (existingState === 'busy') return 'busy'

  const { error: retryError } = await db.from('billing_webhook_events').update({
    status: 'processing',
    error: null,
    updated_at: now,
  }).eq('id', existing.id)
  if (retryError) throw new Error(`Could not retry App Store event: ${retryError.message}`)
  return 'claimed'
}

async function finishEvent(db: any, eventId: string, error?: unknown) {
  const failed = error !== undefined
  const message = failed
    ? (error instanceof Error ? error.message : String(error)).slice(0, 2_000)
    : null
  await db.from('billing_webhook_events').update({
    status: failed ? 'failed' : 'processed',
    error: message,
    processed_at: failed ? null : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('provider', 'app_store').eq('event_id', eventId)
}

async function userExists(db: any, userId: string): Promise<boolean> {
  const { data, error } = await db.auth.admin.getUserById(userId)
  if (error && !/not found/i.test(error.message)) throw new Error(`Could not resolve App Store account: ${error.message}`)
  return Boolean(data?.user)
}

export async function POST(request: Request) {
  let body: z.infer<typeof NotificationSchema>
  try {
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Request is too large' }, { status: 413 })
    }
    const parsed = NotificationSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid notification body' }, { status: 400 })
    body = parsed.data
  } catch {
    return NextResponse.json({ error: 'Invalid notification body' }, { status: 400 })
  }

  let eventId: string | null = null
  let claimed = false
  const db = createAdminClient() as any
  try {
    const { config, verifiers } = getConfiguredAppStoreVerification()
    const verified = await verifyAppStoreNotification(body.signedPayload, verifiers)
    const notification = verified.payload
    eventId = typeof notification.notificationUUID === 'string' ? notification.notificationUUID : null
    const eventType = typeof notification.notificationType === 'string' ? notification.notificationType : 'UNKNOWN'
    if (!eventId) return NextResponse.json({ error: 'Verified notification has no identifier' }, { status: 400 })

    // TEST and summary notifications have no user transaction, but still use
    // the signed notification UUID as their idempotency boundary.
    const signedTransaction = notification.data?.signedTransactionInfo
    const signedRenewal = notification.data?.signedRenewalInfo
    let entitlement: VerifiedAppStoreEntitlement | null = null
    if (signedTransaction) {
      const transaction = await verified.verifier.verifyTransaction(signedTransaction)
      const renewalInfo = signedRenewal
        ? await verified.verifier.verifyRenewalInfo(signedRenewal)
        : null
      const accountToken = transaction.appAccountToken
      if (typeof accountToken === 'string') {
        entitlement = buildVerifiedAppStoreEntitlement(transaction, {
          environment: verified.environment,
          expectedUserId: accountToken,
          products: config.products,
          sandboxReviewUserIds: config.sandboxReviewUserIds,
          notificationType: eventType,
          notificationSubtype: typeof notification.subtype === 'string' ? notification.subtype : undefined,
          notificationSignedDate: notification.signedDate,
          renewalInfo,
        })
      }
    }

    const claim = await claimEvent(db, eventId, eventType)
    if (claim === 'processed') return NextResponse.json({ received: true, duplicate: true })
    if (claim === 'busy') {
      // A successful response here could stop Apple from retrying if the
      // original worker subsequently crashes before persisting entitlement.
      return NextResponse.json(
        { error: 'Notification is already processing' },
        { status: 503, headers: { 'Retry-After': '5' } },
      )
    }
    claimed = true

    if (entitlement && await userExists(db, entitlement.userId)) {
      await persistAppStoreEntitlements(db, [entitlement], {
        userId: entitlement.userId,
        mode: 'notification',
      })
    }

    await finishEvent(db, eventId)
    return NextResponse.json({ received: true })
  } catch (error) {
    if (claimed && eventId) await finishEvent(db, eventId, error)
    if (error instanceof AppStoreConfigurationError) {
      console.error('[billing/app-store/notifications] StoreKit server is not configured:', error.message)
      return NextResponse.json({ error: 'App Store notifications are not configured' }, { status: 503 })
    }
    if (error instanceof AppStoreVerificationError) {
      return NextResponse.json({ error: 'Invalid Apple signature' }, { status: 400 })
    }
    if (error instanceof AppStoreEntitlementError) {
      // A valid notification for an unrecognized or unbound product grants
      // nothing. Returning 200 prevents a permanent payload from retrying.
      if (!claimed && eventId) {
        try {
          const claim = await claimEvent(db, eventId, 'IGNORED')
          if (claim === 'busy') {
            return NextResponse.json(
              { error: 'Notification is already processing' },
              { status: 503, headers: { 'Retry-After': '5' } },
            )
          }
          if (claim === 'claimed') await finishEvent(db, eventId)
        } catch (claimError) {
          console.error('[billing/app-store/notifications] could not record ignored event:', claimError)
          return NextResponse.json({ error: 'Notification processing failed' }, { status: 500 })
        }
      }
      return NextResponse.json({ received: true, ignored: true })
    }
    console.error('[billing/app-store/notifications] processing failed:', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'Notification processing failed' }, { status: 500 })
  }
}
