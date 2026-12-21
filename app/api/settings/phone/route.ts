/**
 * GET /api/settings/phone
 *   Returns only the safe, user-facing verification and consent state.
 *
 * POST /api/settings/phone
 *   Body: { phone_number: "+16507194643", consent: true }
 *   Stores the number and texts a verification code to it.
 *
 * PUT /api/settings/phone
 *   Body: { code: "123456", enable_sms_reminders: true }
 *   Confirms the code, marking the number verified and opted in.
 *
 * DELETE /api/settings/phone
 *   Removes the number and every trace of its verification and consent.
 *
 * Thin adapters over lib/notifications/phoneVerification.ts — the rules about
 * expiry, attempts, and replay live there and are tested without a database.
 */

import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { isValidE164PhoneNumber, deliverSms } from '@/lib/notifications/deliverSms'
import { SETTINGS_DEFAULTS } from '@/lib/settings/schema'
import { ReminderSettingsReconciler } from '@/lib/notifications/reminderSettingsReconciler'
import type { ReminderSettingsRow } from '@/lib/notifications/reminderQueue'
import {
  MAX_VERIFICATION_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  confirmVerificationCode,
  createVerificationChallenge,
  verificationResendWaitSeconds,
  verificationMessage,
} from '@/lib/notifications/phoneVerification'

export const dynamic = 'force-dynamic'

const PHONE_SETTINGS_COLUMNS = [
  'phone_number',
  'phone_verified_at',
  'sms_opt_in_at',
  'sms_opt_out_at',
  'notify_sms',
  'phone_verification_code_hash',
  'phone_verification_expires_at',
  'phone_verification_attempts',
  'notify_in_app',
  'notify_email',
  'notify_push',
  'timezone',
  'synced_event_reminders',
].join(', ')

type PhoneSettingsRow = ReminderSettingsRow & {
  phone_number?: string | null
  phone_verified_at?: string | null
  sms_opt_in_at?: string | null
  sms_opt_out_at?: string | null
  notify_sms?: boolean | null
  phone_verification_code_hash?: string | null
  phone_verification_expires_at?: string | null
  phone_verification_attempts?: number | null
}

async function reconcileUpcomingReminders(supabase: any, userId: string) {
  try {
    const { data, error } = await readPhoneSettings(supabase, userId)
    if (error || !data) return
    await new ReminderSettingsReconciler(supabase, userId, data).reconcileUpcoming()
  } catch (error) {
    // Consent state is already safely persisted. A queue projection can be
    // rebuilt later, so do not turn a successful verification/removal into a
    // misleading failure response.
    console.error('[settings.phone.reminders.reconcile.failed]', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

async function readPhoneSettings(supabase: any, userId: string) {
  return supabase
    .from('user_settings')
    .select(PHONE_SETTINGS_COLUMNS)
    .eq('user_id', userId)
    .maybeSingle() as Promise<{ data: PhoneSettingsRow | null; error: { message: string } | null }>
}

function toPhoneStatus(row: PhoneSettingsRow | null | undefined, now: Date = new Date()) {
  const expiresAt = row?.phone_verification_expires_at ?? null
  const attempts = Number(row?.phone_verification_attempts ?? 0)
  const pending = Boolean(
    row?.phone_verification_code_hash
    && expiresAt
    && Date.parse(expiresAt) > now.getTime()
    && attempts < MAX_VERIFICATION_ATTEMPTS,
  )
  const retryAfterSeconds = row?.phone_verification_code_hash
    ? verificationResendWaitSeconds(expiresAt, now)
    : 0

  return {
    status: !row?.phone_number
      ? 'not_configured'
      : row.phone_verified_at
        ? 'verified'
        : pending
          ? 'pending'
          : 'unverified',
    phone_number: row?.phone_number ?? null,
    verified_at: row?.phone_verified_at ?? null,
    opted_in_at: row?.sms_opt_in_at ?? null,
    opted_out_at: row?.sms_opt_out_at ?? null,
    sms_enabled: row?.notify_sms === true,
    verification: {
      pending,
      expires_at: pending ? expiresAt : null,
      attempts_remaining: pending ? Math.max(0, MAX_VERIFICATION_ATTEMPTS - attempts) : 0,
      resend_available_in_seconds: retryAfterSeconds,
    },
  }
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await readPhoneSettings(auth.supabase as any, auth.user.id)
  if (error) {
    return NextResponse.json({ error: error.message, code: 'SETTINGS_READ_FAILED' }, { status: 500 })
  }
  return NextResponse.json(toPhoneStatus(data))
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const phoneNumber = String(body?.phone_number ?? '').trim()

  if (body?.consent !== true) {
    return NextResponse.json({
      error: 'You must agree to receive ScholarCal SMS reminders before requesting a code.',
      code: 'SMS_CONSENT_REQUIRED',
    }, { status: 400 })
  }

  if (!isValidE164PhoneNumber(phoneNumber)) {
    return NextResponse.json({
      error: 'Phone number must be in E.164 format, e.g. +16507194643',
      code: 'INVALID_PHONE_FORMAT',
    }, { status: 400 })
  }

  const { data: existing, error: readError } = await readPhoneSettings(supabase as any, user.id)
  if (readError) {
    return NextResponse.json({ error: readError.message, code: 'SETTINGS_READ_FAILED' }, { status: 500 })
  }

  const retryAfterSeconds = existing?.phone_verification_code_hash
    ? verificationResendWaitSeconds(existing.phone_verification_expires_at)
    : 0
  if (retryAfterSeconds > 0) {
    return NextResponse.json({
      error: `Wait ${retryAfterSeconds} seconds before requesting another code.`,
      code: 'VERIFICATION_RATE_LIMITED',
      retry_after_seconds: retryAfterSeconds,
    }, {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSeconds) },
    })
  }

  let challenge
  try {
    challenge = createVerificationChallenge(user.id)
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Phone verification is unavailable',
      code: 'VERIFICATION_UNAVAILABLE',
    }, { status: 503 })
  }

  let writeError: { message: string } | null = null
  if (!existing) {
    const result = await (supabase as any)
      .from('user_settings')
      .insert({ user_id: user.id, ...SETTINGS_DEFAULTS, phone_number: phoneNumber, ...challenge.patch })
    writeError = result.error
  } else {
    if (existing.phone_number !== phoneNumber) {
      // The BEFORE trigger intentionally clears every proof/consent field when
      // a number changes. It would also clear a challenge supplied in this same
      // UPDATE, so change the number first and persist the challenge second.
      const numberResult = await (supabase as any)
        .from('user_settings')
        .update({ phone_number: phoneNumber, notify_sms: false })
        .eq('user_id', user.id)
      writeError = numberResult.error
    }
    if (!writeError) {
      const challengeResult = await (supabase as any)
        .from('user_settings')
        .update(challenge.patch)
        .eq('user_id', user.id)
      writeError = challengeResult.error
    }
  }
  if (writeError) {
    return NextResponse.json({ error: writeError.message, code: 'SETTINGS_UPDATE_FAILED' }, { status: 500 })
  }

  if (existing?.phone_number && existing.phone_number !== phoneNumber) {
    await reconcileUpcomingReminders(supabase as any, user.id)
  }

  // Sending is what proves control, so a send failure must not leave the user
  // staring at a code entry box with no code coming. Report it plainly.
  const sent = await deliverSms(phoneNumber, verificationMessage(challenge.code))
  if (!sent.success) {
    // Do not advertise a pending challenge for a code that never left Twilio.
    await (supabase as any)
      .from('user_settings')
      .update({
        phone_verification_code_hash: null,
        phone_verification_expires_at: null,
        phone_verification_attempts: 0,
      })
      .eq('user_id', user.id)
    return NextResponse.json({
      error: sent.error ?? 'Could not send the verification code',
      code: 'VERIFICATION_SEND_FAILED',
    }, { status: 502 })
  }

  return NextResponse.json({
    status: 'code_sent',
    phone_number: phoneNumber,
    expires_in_minutes: 10,
    expires_at: challenge.patch.phone_verification_expires_at,
    attempts_allowed: MAX_VERIFICATION_ATTEMPTS,
    resend_available_in_seconds: VERIFICATION_RESEND_COOLDOWN_SECONDS,
  })
}

export async function PUT(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const code = String(body?.code ?? '').trim()
  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json({ error: 'Enter the 6-digit code', code: 'INVALID_CODE_FORMAT' }, { status: 400 })
  }

  const { data: row, error: readError } = await (supabase as any)
    .from('user_settings')
    .select(PHONE_SETTINGS_COLUMNS)
    .eq('user_id', user.id)
    .maybeSingle()
  if (readError) {
    return NextResponse.json({ error: readError.message, code: 'SETTINGS_READ_FAILED' }, { status: 500 })
  }

  const outcome = confirmVerificationCode({ row, code, userId: user.id })

  if (outcome.status === 'mismatch') {
    // Persist the attempt count even though the request failed — otherwise the
    // limit never advances and the lockout is decorative.
    await (supabase as any).from('user_settings').update(outcome.patch).eq('user_id', user.id)
    return NextResponse.json({
      error: 'That code is not right',
      code: 'CODE_MISMATCH',
      attempts_remaining: outcome.attemptsRemaining,
    }, { status: 400 })
  }

  if (outcome.status !== 'verified') {
    const messages = {
      expired: 'That code has expired. Request a new one.',
      no_challenge: 'No verification is in progress. Request a code first.',
      too_many_attempts: 'Too many incorrect attempts. Request a new code.',
    } as const
    return NextResponse.json({
      error: messages[outcome.status],
      code: outcome.status.toUpperCase(),
    }, { status: 400 })
  }

  const verifiedPatch = {
    ...outcome.patch,
    ...(body?.enable_sms_reminders === true ? { notify_sms: true } : {}),
  }
  const { error: writeError } = await (supabase as any)
    .from('user_settings')
    .update(verifiedPatch)
    .eq('user_id', user.id)
  if (writeError) {
    return NextResponse.json({ error: writeError.message, code: 'SETTINGS_UPDATE_FAILED' }, { status: 500 })
  }


  await reconcileUpcomingReminders(supabase as any, user.id)

  return NextResponse.json(toPhoneStatus({ ...row, ...verifiedPatch }))
}

export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const { error } = await (supabase as any)
    .from('user_settings')
    .update({
      phone_number: null,
      notify_sms: false,
      phone_verified_at: null,
      sms_opt_in_at: null,
      sms_opt_out_at: null,
      phone_verification_code_hash: null,
      phone_verification_expires_at: null,
      phone_verification_attempts: 0,
    })
    .eq('user_id', user.id)
  if (error) {
    return NextResponse.json({ error: error.message, code: 'SETTINGS_UPDATE_FAILED' }, { status: 500 })
  }


  await reconcileUpcomingReminders(supabase as any, user.id)

  return NextResponse.json(toPhoneStatus(null))
}
