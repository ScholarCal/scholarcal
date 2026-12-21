/**
 * Classifies native push provider failures (NTF-011).
 *
 * Shared by the Deno reminders-dispatch edge function and the Next.js
 * delivery path (lib/notifications/deliverMobilePush.ts), so both retire dead
 * device tokens by the same rules. Keep this file dependency-free: it is
 * imported by both runtimes.
 *
 * A "retired" token is one the provider says will never work again. The
 * subscription row is disabled (enabled=false) and the delivery is not
 * retried for it; the app re-registers a fresh token on its next launch
 * (NTF-010), and the subscriptions upsert re-enables the row if the same
 * token comes back.
 */

export type ApnsEnvironment = 'production' | 'sandbox'

export type PushFailureClassification = {
  /** The provider says this token is dead: disable the subscription row. */
  retireToken: boolean
  /** Retrying this subscription cannot succeed, so the job must not retry for it. */
  permanent: boolean
  /** Stable, credential-free code recorded with the attempt. */
  code: string
}

export function apnsEnvironment(value: string | null | undefined): ApnsEnvironment {
  return value === 'sandbox' ? 'sandbox' : 'production'
}

export function classifyApnsFailure(
  status: number,
  reason: string | null | undefined,
  environment: ApnsEnvironment,
): PushFailureClassification {
  if (status === 410 || reason === 'Unregistered') {
    return { retireToken: true, permanent: true, code: 'APNS_UNREGISTERED' }
  }
  if (reason === 'BadDeviceToken') {
    // Against the production gateway this means the token is stale or was
    // issued to a sandbox (Xcode debug) build: it will never work here.
    // Against the sandbox gateway it usually means a production token reached
    // a sandbox-configured server, so the row is kept for the production
    // sender — but retrying from this server is still pointless.
    return environment === 'production'
      ? { retireToken: true, permanent: true, code: 'APNS_BAD_DEVICE_TOKEN' }
      : { retireToken: false, permanent: true, code: 'APNS_BAD_DEVICE_TOKEN_SANDBOX' }
  }
  if (reason === 'DeviceTokenNotForTopic') {
    return { retireToken: true, permanent: true, code: 'APNS_TOKEN_NOT_FOR_TOPIC' }
  }
  return { retireToken: false, permanent: false, code: 'APNS_PROVIDER_ERROR' }
}

// ---------------------------------------------------------------------------
// NTF-020: development-gateway fallback.
//
// An app run from Xcode (a Debug build) is issued a development device token.
// The production gateway answers 400 BadDeviceToken for it, the same answer it
// gives for a token that is simply dead, so a production-configured server
// could never reach a development build and retired its token on first use.
// The same signing key and topic are valid on both gateways, so a production
// BadDeviceToken is asked once more of the development gateway before NTF-011
// decides the token's fate.

export const APNS_HOSTS: Record<ApnsEnvironment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
}

/** One gateway's answer. `reason` is APNs's own reason string, when it sent one. */
export type ApnsAttempt = { status: number; reason: string | null; id: string | null }

export type ApnsOutcome =
  | { delivered: true; id: string | null; environment: ApnsEnvironment }
  | { delivered: false; status: number; reason: string | null; failure: PushFailureClassification }

/** `APNS_SANDBOX_FALLBACK=off` (or false / 0) turns the fallback off; anything else leaves it on. */
export function apnsSandboxFallbackEnabled(value: string | null | undefined): boolean {
  return !['off', 'false', '0'].includes((value ?? '').trim().toLowerCase())
}

/**
 * The other gateway to ask, or null. Only a production server's BadDeviceToken
 * qualifies: every other answer already says what is wrong, and a
 * sandbox-configured server keeps its NTF-011 behaviour.
 */
export function apnsFallbackEnvironment(
  environment: ApnsEnvironment,
  status: number,
  reason: string | null | undefined,
  enabled = true,
): ApnsEnvironment | null {
  return enabled && environment === 'production' && status !== 410 && reason === 'BadDeviceToken' ? 'sandbox' : null
}

/**
 * Sends through the configured gateway, then through the development gateway
 * when production rejected the token as BadDeviceToken. `send` performs one
 * request against the given environment; both runtimes pass their own
 * transport (HTTP/2 in Node, fetch in Deno).
 *
 * A token is retired only on a gateway's explicit word: both rejecting it, or
 * the development gateway reporting it unregistered. If the development
 * gateway cannot answer (unreachable, throttled, erroring) the token may still
 * be a valid development token, so the row is kept and the job may retry.
 * An error thrown by the first request propagates to the caller unchanged.
 */
export async function sendApnsWithFallback(
  send: (environment: ApnsEnvironment) => Promise<ApnsAttempt>,
  environment: ApnsEnvironment,
  options: { fallback?: boolean } = {},
): Promise<ApnsOutcome> {
  const first = await send(environment)
  if (first.status === 200) return { delivered: true, id: first.id, environment }

  const other = apnsFallbackEnvironment(environment, first.status, first.reason, options.fallback !== false)
  const rejected = (failure: PushFailureClassification): ApnsOutcome =>
    ({ delivered: false, status: first.status, reason: first.reason, failure })
  if (!other) return rejected(classifyApnsFailure(first.status, first.reason, environment))

  let second: ApnsAttempt
  try {
    second = await send(other)
  } catch {
    return rejected({ retireToken: false, permanent: false, code: 'APNS_SANDBOX_UNREACHABLE' })
  }
  if (second.status === 200) return { delivered: true, id: second.id, environment: other }
  // Neither gateway knows the token: the production verdict stands (NTF-011).
  if (second.reason === 'BadDeviceToken') return rejected(classifyApnsFailure(first.status, first.reason, environment))
  // Anything else is the development gateway's own answer (throttled, auth,
  // unregistered): report that answer, not production's BadDeviceToken, so the
  // recorded reason and its code describe the same failure.
  return { delivered: false, status: second.status, reason: second.reason, failure: classifyApnsFailure(second.status, second.reason, other) }
}

type FcmErrorBody = {
  error?: {
    status?: string
    message?: string
    details?: Array<{
      errorCode?: string
      fieldViolations?: Array<{ field?: string }>
    }>
  }
}

function fcmTokenIsTheProblem(error: NonNullable<FcmErrorBody['error']>): boolean {
  // INVALID_ARGUMENT also covers malformed payloads; only retire the token
  // when FCM says the token itself is what it rejected.
  if (/registration token/i.test(error.message ?? '')) return true
  return (error.details ?? []).some((detail) =>
    (detail.fieldViolations ?? []).some((violation) => violation.field === 'message.token'))
}

export function classifyFcmFailure(status: number, response: unknown): PushFailureClassification {
  const error = response && typeof response === 'object'
    ? (response as FcmErrorBody).error
    : undefined
  const codes = error?.details?.map((detail) => detail.errorCode) ?? []

  if (status === 404 || error?.status === 'NOT_FOUND' || codes.includes('UNREGISTERED')) {
    return { retireToken: true, permanent: true, code: 'FCM_UNREGISTERED' }
  }
  if (codes.includes('SENDER_ID_MISMATCH')) {
    return { retireToken: true, permanent: true, code: 'FCM_SENDER_ID_MISMATCH' }
  }
  if (error && (codes.includes('INVALID_ARGUMENT') || error.status === 'INVALID_ARGUMENT') && fcmTokenIsTheProblem(error)) {
    return { retireToken: true, permanent: true, code: 'FCM_INVALID_TOKEN' }
  }
  return { retireToken: false, permanent: false, code: 'FCM_PROVIDER_ERROR' }
}

export type PushAttemptResult = {
  success: boolean
  error: string | null
  provider_message_id: string | null
  disable_subscription?: boolean
  permanent?: boolean
  error_code?: string | null
}

export type PushFanoutOutcome = {
  success: boolean
  retryable: boolean
  providerMessageId: string | null
  errorCode: string | null
  errorMessage: string | null
}

/** One line per failed subscription, never including the token. */
export function describePushFailure(result: PushAttemptResult): string {
  const message = result.error ?? 'Push delivery failed'
  const code = result.error_code ? `${result.error_code}: ` : ''
  return `${code}${message}${result.disable_subscription ? ' (subscription disabled)' : ''}`
}

/**
 * Settle one push job from its per-subscription results. Any delivery wins.
 * Otherwise the job retries only when at least one failure was transient: a
 * retired or permanently rejected token never leaves the job in
 * PUSH_PROVIDER_RETRYING. When every failure retired its token the job records
 * PUSH_TOKEN_RETIRED so dead devices are distinguishable from configuration
 * faults (PUSH_SUBSCRIPTION_INVALID).
 */
export function summarizePushFanout(
  results: PushAttemptResult[],
  isPermanentConfigurationFailure: (message: string) => boolean,
): PushFanoutOutcome {
  let providerMessageId: string | null = null
  let allPermanent = true
  let allRetired = true
  const errors: string[] = []
  for (const result of results) {
    if (result.success) {
      providerMessageId = providerMessageId ?? result.provider_message_id
      continue
    }
    errors.push(describePushFailure(result))
    if (!result.disable_subscription) allRetired = false
    if (!result.disable_subscription && !result.permanent && !isPermanentConfigurationFailure(result.error ?? 'Push delivery failed')) {
      allPermanent = false
    }
  }
  if (results.some((result) => result.success)) {
    return { success: true, retryable: false, providerMessageId, errorCode: null, errorMessage: null }
  }
  return {
    success: false,
    retryable: !allPermanent,
    providerMessageId: null,
    errorCode: !allPermanent
      ? 'PUSH_PROVIDER_RETRYING'
      : results.length > 0 && allRetired ? 'PUSH_TOKEN_RETIRED' : 'PUSH_SUBSCRIPTION_INVALID',
    errorMessage: errors.join('; ') || 'Push delivery failed',
  }
}
