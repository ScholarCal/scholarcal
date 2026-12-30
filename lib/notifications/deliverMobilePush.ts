import { deviceJobCollapseId } from '../../supabase/functions/_shared/iosSurface'
import { normalizePushPrivateKey, pushPresentation, applePushPayload, reminderPushText } from '../../supabase/functions/_shared/pushPresentation'
import {
  APNS_HOSTS,
  apnsEnvironment,
  apnsSandboxFallbackEnabled,
  classifyApnsFailure,
  classifyFcmFailure,
  sendApnsWithFallback,
} from '../../supabase/functions/_shared/pushTokenErrors'
import { liveActivityHeaders } from '../../supabase/functions/_shared/liveActivity'
import * as http2 from 'node:http2'
import { importPKCS8, SignJWT } from 'jose'
import type { PushPayload, PushResult } from './deliverPush'

export type MobilePushProvider = 'apns' | 'fcm'

export type MobilePushResult = PushResult & {
  /** The provider retired this token: disable the subscription row. */
  disable_subscription: boolean
  /** Retrying this subscription cannot succeed (NTF-011). Implied by disable_subscription. */
  permanent?: boolean
  /** Stable provider failure code, e.g. APNS_BAD_DEVICE_TOKEN or FCM_INVALID_TOKEN. */
  error_code?: string | null
}

type HttpResponse = {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

type ApnsDependencies = {
  authorization?: string
  topic?: string
  environment?: 'production' | 'sandbox'
  /** NTF-020: ask the development gateway when production answers BadDeviceToken. Defaults to APNS_SANDBOX_FALLBACK (on). */
  sandboxFallback?: boolean
  request?: (host: string, path: string, headers: Record<string, string>, body: string) => Promise<HttpResponse>
}

type FcmDependencies = {
  accessToken?: string
  projectId?: string
  fetch?: typeof fetch
}

function notificationCollapseId(payload: PushPayload): string | null {
  const value = payload.data?.notification_job_id
  if (typeof value !== 'string' || !value.trim()) return null
  // APNs allows at most 64 bytes. Queue IDs are UUIDs, but bound arbitrary
  // internal callers too.
  return value.trim().slice(0, 64)
}

let cachedApnsAuthorization: { value: string; expiresAt: number } | null = null
let cachedFcmAccessToken: { value: string; expiresAt: number } | null = null

function privateKey(value: string): string {
  return normalizePushPrivateKey(value)
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export const buildApnsPayload = applePushPayload

function stringifyFcmData(data: Record<string, unknown> | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(data ?? {})) {
    result[key] = typeof value === 'string' ? value : JSON.stringify(value)
  }
  return result
}

export function buildFcmMessage(token: string, payload: PushPayload) {
  const collapseId = notificationCollapseId(payload)
  const presentation = pushPresentation(payload.data)
  return {
    message: {
      token,
      notification: reminderPushText(payload),
      data: stringifyFcmData(payload.data),
      android: {
        priority: 'high' as const,
        ...(collapseId ? { collapse_key: collapseId } : {}),
        ttl: `${presentation.ttl}s`,
        notification: { sound: 'default', channel_id: presentation.channelId, tag: collapseId ?? undefined },
      },
      apns: {
        ...(collapseId ? { headers: { 'apns-collapse-id': collapseId } } : {}),
        payload: applePushPayload(payload),
      },
    },
  }
}

/**
 * Whether APNs retired the token. BadDeviceToken only counts against the
 * production gateway: from a sandbox-configured server it usually means a
 * production token, which must stay enabled for the production sender.
 */
export function isPermanentApnsFailure(
  status: number,
  reason: string | null,
  environment: 'production' | 'sandbox' = 'production',
): boolean {
  return classifyApnsFailure(status, reason, environment).retireToken
}

export function isPermanentFcmFailure(status: number, response: unknown): boolean {
  return classifyFcmFailure(status, response).retireToken
}

async function apnsAuthorization(): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (cachedApnsAuthorization && cachedApnsAuthorization.expiresAt > now + 60) {
    return cachedApnsAuthorization.value
  }

  const keyId = process.env.APNS_KEY_ID
  const teamId = process.env.APNS_TEAM_ID
  const keyPem = process.env.APNS_PRIVATE_KEY
  if (!keyId || !teamId || !keyPem) {
    throw new Error('APNs credentials are not configured')
  }

  const key = await importPKCS8(privateKey(keyPem), 'ES256')
  const value = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt(now)
    .sign(key)

  cachedApnsAuthorization = { value, expiresAt: now + 50 * 60 }
  return value
}

async function sendHttp2(
  host: string,
  path: string,
  headers: Record<string, string>,
  body: string,
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(host)
    let settled = false

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      client.close()
      reject(error)
    }
    client.setTimeout(15_000, () => { fail(new Error('APNs delivery timed out')); client.destroy() })
    client.once('error', fail)

    const request = client.request({
      ':method': 'POST',
      ':path': path,
      ...headers,
    })
    let status = 0
    let responseHeaders: http2.IncomingHttpHeaders = {}
    let responseBody = ''

    request.setEncoding('utf8')
    request.on('response', (incomingHeaders) => {
      responseHeaders = incomingHeaders
      status = Number(incomingHeaders[':status'] ?? 0)
    })
    request.on('data', (chunk) => { responseBody += chunk })
    request.once('error', fail)
    request.on('end', () => {
      if (settled) return
      settled = true
      client.close()
      const normalized: Record<string, string | string[] | undefined> = {}
      for (const [name, value] of Object.entries(responseHeaders)) {
        if (!name.startsWith(':')) normalized[name] = value
      }
      resolve({ status, headers: normalized, body: responseBody })
    })
    request.end(body)
  })
}

export async function deliverApnsPush(
  token: string,
  payload: PushPayload,
  dependencies: ApnsDependencies = {},
): Promise<MobilePushResult> {
  try {
    const topic = dependencies.topic ?? process.env.APNS_BUNDLE_ID
    if (!topic) throw new Error('APNS_BUNDLE_ID is not configured')

    const authorization = dependencies.authorization ?? await apnsAuthorization()
    const environment = apnsEnvironment(dependencies.environment ?? process.env.APNS_ENVIRONMENT)
    const collapseId = deviceJobCollapseId(payload.data) ?? notificationCollapseId(payload)
    const path = `/3/device/${encodeURIComponent(token)}`
    const headers = {
      authorization: `bearer ${authorization}`,
      'apns-topic': topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(pushPresentation(payload.data).expiration),
      'content-type': 'application/json',
      ...(collapseId ? { 'apns-collapse-id': collapseId } : {}),
    }
    const body = JSON.stringify(buildApnsPayload(payload))
    const request = dependencies.request ?? sendHttp2
    // NTF-020: the same request, against whichever gateway is asked.
    const outcome = await sendApnsWithFallback(async (target) => {
      const response = await request(APNS_HOSTS[target], path, headers, body)
      const id = response.headers['apns-id']
      let parsed: { reason?: string } = {}
      if (response.status !== 200) {
        try { parsed = JSON.parse(response.body || '{}') as { reason?: string } } catch { /* non-JSON error body */ }
      }
      return { status: response.status, reason: parsed.reason ?? null, id: Array.isArray(id) ? (id[0] ?? null) : (id ?? null) }
    }, environment, { fallback: dependencies.sandboxFallback ?? apnsSandboxFallbackEnabled(process.env.APNS_SANDBOX_FALLBACK) })

    if (outcome.delivered) {
      return { success: true, provider_message_id: outcome.id, error: null, disable_subscription: false }
    }
    return {
      success: false,
      provider_message_id: null,
      error: outcome.reason ?? `APNs returned HTTP ${outcome.status}`,
      disable_subscription: outcome.failure.retireToken,
      permanent: outcome.failure.permanent,
      error_code: outcome.failure.code,
    }
  } catch (error) {
    return {
      success: false,
      provider_message_id: null,
      error: errorMessage(error, 'APNs delivery failed'),
      disable_subscription: false,
    }
  }
}

/**
 * DEV-043: an ActivityKit push (start, update or end a Live Activity) to a
 * push-to-start or activity token, through the same signed APNs client and
 * the same development-gateway fallback as alert pushes.
 */
export async function deliverApnsLiveActivity(
  token: string,
  payload: unknown,
  expiresAt?: number,
  dependencies: ApnsDependencies = {},
): Promise<{ ok: boolean; retireToken?: boolean; error?: string }> {
  try {
    const bundle = dependencies.topic ?? process.env.APNS_BUNDLE_ID
    if (!bundle) throw new Error('APNS_BUNDLE_ID is not configured')
    const authorization = dependencies.authorization ?? await apnsAuthorization()
    const environment = apnsEnvironment(dependencies.environment ?? process.env.APNS_ENVIRONMENT)
    const headers = { authorization: `bearer ${authorization}`, ...liveActivityHeaders(bundle, expiresAt) }
    const body = JSON.stringify(payload)
    const request = dependencies.request ?? sendHttp2
    const outcome = await sendApnsWithFallback(async (target) => {
      const response = await request(APNS_HOSTS[target], `/3/device/${encodeURIComponent(token)}`, headers, body)
      let parsed: { reason?: string } = {}
      if (response.status !== 200) {
        try { parsed = JSON.parse(response.body || '{}') as { reason?: string } } catch { /* non-JSON error body */ }
      }
      return { status: response.status, reason: parsed.reason ?? null, id: null }
    }, environment, { fallback: dependencies.sandboxFallback ?? apnsSandboxFallbackEnabled(process.env.APNS_SANDBOX_FALLBACK) })
    if (outcome.delivered) return { ok: true }
    return { ok: false, retireToken: outcome.failure.retireToken, error: outcome.reason ?? `APNs returned HTTP ${outcome.status}` }
  } catch (error) {
    return { ok: false, error: errorMessage(error, 'APNs live activity delivery failed') }
  }
}

type FcmCredentials = {
  project_id: string
  client_email: string
  private_key: string
}

function fcmCredentials(): FcmCredentials {
  if (process.env.FCM_SERVICE_ACCOUNT_JSON) {
    const parsed = JSON.parse(process.env.FCM_SERVICE_ACCOUNT_JSON) as Partial<FcmCredentials>
    if (parsed.project_id && parsed.client_email && parsed.private_key) return parsed as FcmCredentials
  }

  const project_id = process.env.FCM_PROJECT_ID
  const client_email = process.env.FCM_CLIENT_EMAIL
  const key = process.env.FCM_PRIVATE_KEY
  if (!project_id || !client_email || !key) {
    throw new Error('FCM service-account credentials are not configured')
  }
  return { project_id, client_email, private_key: key }
}

async function fcmAccessToken(fetchImpl: typeof fetch): Promise<{ token: string; projectId: string }> {
  const now = Math.floor(Date.now() / 1000)
  const credentials = fcmCredentials()
  if (cachedFcmAccessToken && cachedFcmAccessToken.expiresAt > now + 60) {
    return { token: cachedFcmAccessToken.value, projectId: credentials.project_id }
  }

  const key = await importPKCS8(privateKey(credentials.private_key), 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(credentials.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key)

  const response = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  const body = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string }
  if (!response.ok || !body.access_token) {
    throw new Error(body.error_description ?? 'FCM OAuth token exchange failed')
  }

  cachedFcmAccessToken = {
    value: body.access_token,
    expiresAt: now + Math.max(60, body.expires_in ?? 3600),
  }
  return { token: body.access_token, projectId: credentials.project_id }
}

export async function deliverFcmPush(
  token: string,
  payload: PushPayload,
  dependencies: FcmDependencies = {},
): Promise<MobilePushResult> {
  try {
    const fetchImpl = dependencies.fetch ?? fetch
    const credentials = dependencies.accessToken && dependencies.projectId
      ? { token: dependencies.accessToken, projectId: dependencies.projectId }
      : await fcmAccessToken(fetchImpl)

    const response = await fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`,
      {
        method: 'POST',
    signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${credentials.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildFcmMessage(token, payload)),
      },
    )
    const body = await response.json().catch(() => ({})) as { name?: string; error?: { message?: string } }
    if (response.ok) {
      return {
        success: true,
        provider_message_id: body.name ?? null,
        error: null,
        disable_subscription: false,
      }
    }

    const failure = classifyFcmFailure(response.status, body)
    return {
      success: false,
      provider_message_id: null,
      error: body.error?.message ?? `FCM returned HTTP ${response.status}`,
      disable_subscription: failure.retireToken,
      permanent: failure.permanent,
      error_code: failure.code,
    }
  } catch (error) {
    return {
      success: false,
      provider_message_id: null,
      error: errorMessage(error, 'FCM delivery failed'),
      disable_subscription: false,
    }
  }
}

export async function deliverMobilePush(
  provider: MobilePushProvider,
  token: string,
  payload: PushPayload,
): Promise<MobilePushResult> {
  return provider === 'apns'
    ? deliverApnsPush(token, payload)
    : deliverFcmPush(token, payload)
}
