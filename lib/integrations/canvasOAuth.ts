import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
/**
 * Canvas OAuth helpers.
 *
 * Security invariants enforced here:
 * - Domain validation: only *.instructure.com or explicitly allowlisted domains
 *   are accepted. Prevents SSRF against internal network hosts.
 * - State token: HMAC-SHA256 signed, contains userId + domain + expiry.
 *   Verified before any code exchange. Prevents CSRF.
 * - Token exchange: server-side only. Client secret never leaves the backend.
 * - Refresh: server-side only. Returns new tokens to caller for DB update.
 */

import { rejectedGrant } from './calendarHealth'
import { createHmac, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

// ── Domain validation (SSRF guard) ──────────────────────────────────────────

const CANVAS_DOMAIN_ALLOWLIST_SUFFIXES = ['.instructure.com', '.canvas.net']

// Additional institution-specific overrides can be added here or via env var
const EXTRA_ALLOWED_DOMAINS: string[] = process.env.CANVAS_EXTRA_DOMAINS
  ? process.env.CANVAS_EXTRA_DOMAINS.split(',').map(d => d.trim().toLowerCase())
  : []

const BLOCKED_HOSTS = /^(localhost|127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|0\.0\.0\.0|::1)/i

export function validateCanvasDomain(rawDomain: string): string {
  // Strip protocol + trailing slash — already done in token route but re-validate here
  const domain = rawDomain.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase()

  if (!domain) throw new CanvasOAuthError('INVALID_DOMAIN', 'Domain is required')

  // Block private network ranges and localhost — SSRF protection
  if (!/^[a-z0-9.-]+$/.test(domain) || BLOCKED_HOSTS.test(domain)) {
    throw new CanvasOAuthError('INVALID_DOMAIN', 'Domain is not an allowed Canvas hostname')
  }

  const isAllowlisted = domain === 'canvas.fau.edu' ||
    CANVAS_DOMAIN_ALLOWLIST_SUFFIXES.some(suffix => domain.endsWith(suffix)) ||
    EXTRA_ALLOWED_DOMAINS.includes(domain)

  if (!isAllowlisted) {
    throw new CanvasOAuthError(
      'INVALID_DOMAIN',
      'Domain must be a Canvas/Instructure hostname (*.instructure.com)'
    )
  }

  return domain
}

// ── State token (CSRF protection) ────────────────────────────────────────────

type StatePayload = {
  userId: string
  domain: string
  exp: number // unix timestamp (seconds)
}

const STATE_TTL_SECONDS = 600 // 10 minutes

function hmacSign(data: string): string {
  const secret = process.env.APP_SECRET || process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('APP_SECRET (or NEXTAUTH_SECRET) is not set')
  return createHmac('sha256', secret).update(data).digest('hex')
}

export function createOAuthState(userId: string, domain: string): string {
  const payload: StatePayload = {
    userId,
    domain,
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = hmacSign(body)
  return `${body}.${sig}`
}

export function verifyOAuthState(state: string): StatePayload {
  const dot = state.lastIndexOf('.')
  if (dot === -1) throw new CanvasOAuthError('INVALID_STATE', 'Malformed state token')

  const body = state.slice(0, dot)
  const sig = state.slice(dot + 1)
  const expectedSig = hmacSign(body)

  // Constant-time comparison to prevent timing attacks
  if (!timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'))) {
    throw new CanvasOAuthError('INVALID_STATE', 'State signature invalid')
  }

  let payload: StatePayload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    throw new CanvasOAuthError('INVALID_STATE', 'State payload malformed')
  }

  if (Math.floor(Date.now() / 1000) > payload.exp) {
    throw new CanvasOAuthError('STATE_EXPIRED', 'OAuth state expired — please try again')
  }

  return payload
}

// ── Canvas OAuth URLs ────────────────────────────────────────────────────────

export function canvasAuthorizeUrl(domain: string, state: string): string {
  const clientId = process.env.CANVAS_OAUTH_CLIENT_ID
  if (!clientId) throw new CanvasOAuthError('CONFIG', 'CANVAS_OAUTH_CLIENT_ID is not set')

  const redirectUri = canvasRedirectUri()
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
    // Canvas scopes needed for read-only calendar and assignment sync.
    // `listAssignments` calls the per-course assignments endpoint; omitting its
    // explicit scope let OAuth connections succeed while silently returning
    // calendar events without coursework at institutions that enforce scoped
    // developer keys.
    // Full scope list: https://canvas.instructure.com/doc/api/file.oauth_endpoints.html
    scope: [
      '/auth/userinfo',
      'url:GET|/api/v1/courses',
      'url:GET|/api/v1/calendar_events',
      'url:GET|/api/v1/courses/:course_id/assignments',
    ].join(' '),
  })

  return `https://${domain}/login/oauth2/auth?${params.toString()}`
}

function canvasRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL
  if (!base) throw new CanvasOAuthError('CONFIG', 'NEXT_PUBLIC_APP_URL is not set')
  return `${base.replace(/\/$/, '')}/api/integrations/canvas/oauth/callback`
}

// ── Token exchange (authorization_code → access + refresh) ─────────────────

export type CanvasTokens = {
  access_token: string
  refresh_token: string
  expires_in: number // seconds until expiry
  token_type: string
}

export async function exchangeCanvasCode(domain: string, code: string): Promise<CanvasTokens> {
  const clientId = process.env.CANVAS_OAUTH_CLIENT_ID
  const clientSecret = process.env.CANVAS_OAUTH_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new CanvasOAuthError('CONFIG', 'Canvas OAuth client credentials not configured')
  }

  const res = await fetch(`https://${domain}/login/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: canvasRedirectUri(),
      code,
    }).toString(),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new CanvasOAuthError('TOKEN_EXCHANGE_FAILED', `Canvas token exchange failed (${res.status}): ${body}`)
  }

  const data = await res.json() as CanvasTokens
  if (!data.access_token) {
    throw new CanvasOAuthError('TOKEN_EXCHANGE_FAILED', 'Canvas returned no access_token')
  }

  return data
}

// ── Token refresh ────────────────────────────────────────────────────────────

export async function refreshCanvasToken(
  domain: string,
  refreshToken: string
): Promise<CanvasTokens> {
  const clientId = process.env.CANVAS_OAUTH_CLIENT_ID
  const clientSecret = process.env.CANVAS_OAUTH_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new CanvasOAuthError('CONFIG', 'Canvas OAuth client credentials not configured')
  }

  const res = await fetch(`https://${validateCanvasDomain(domain)}/login/oauth2/token`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }).toString(),
  })

  if (!res.ok) {
    const failure = await res.json().catch(() => null)
    if (rejectedGrant(failure?.error) || (res.status === 401 && !failure?.error)) {
      throw new CanvasOAuthError('GRANT_REJECTED', failure?.error || 'unauthorized')
    }
    throw new CanvasOAuthError('REFRESH_FAILED', `Canvas refresh failed (${res.status})`)
  }

  const data = await res.json() as CanvasTokens
  if (!data.access_token) {
    throw new CanvasOAuthError('REFRESH_FAILED', 'Canvas refresh returned no access_token')
  }

  return data
}

// ── DB helpers ───────────────────────────────────────────────────────────────

/**
 * Persists Canvas OAuth tokens into calendar_integrations.
 * Uses the existing access_token / refresh_token columns (provider-agnostic).
 * Also records canvas_domain for use in API calls.
 */
export async function persistCanvasOAuthTokens(
  supabase: SupabaseClient<Database>,
  userId: string,
  domain: string,
  tokens: CanvasTokens
) {
  const expiresAt = tokens.expires_in > 0
    ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
    : undefined

  const payload: Database['public']['Tables']['calendar_integrations']['Insert'] = {
    user_id: userId,
    provider: 'canvas',
    canvas_domain: domain,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    status: 'active',
    last_sync_error: null,
    last_sync_at: null,
    canvas_access_token: null,
    token_expires_at: expiresAt ?? null,
  }

  const { error } = await calendarIntegrations(supabase)
    .upsert(payload, { onConflict: 'user_id,provider' })

  if (error) throw error
}

/**
 * Loads the Canvas connection, refreshing the OAuth token if within 5 minutes
 * of expiry. Only rejected grants expire the connection.
 *
 * Returns null if no active connection exists.
 */
export async function getCanvasOAuthConnection(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<{ domain: string; accessToken: string; connectionId: string } | null> {
  const { data, error } = await calendarIntegrations(supabase)
    .select('id, canvas_domain, access_token, refresh_token, token_expires_at')
    .eq('user_id', userId)
    .eq('provider', 'canvas')
    .eq('status', 'active')
    .maybeSingle()

  if (error || !data || !data.canvas_domain || !data.access_token) return null

  // Check if token expires within 5 minutes
  const expiresAt = data.token_expires_at ? new Date(data.token_expires_at) : null
  const nearExpiry = expiresAt && expiresAt.getTime() - Date.now() < 5 * 60 * 1000

  if (nearExpiry && data.refresh_token) {
    try {
      const newTokens = await refreshCanvasToken(data.canvas_domain, data.refresh_token)
      const { error } = await calendarIntegrations(supabase).update({
        access_token: newTokens.access_token,
        refresh_token: newTokens.refresh_token || data.refresh_token,
        token_expires_at: newTokens.expires_in > 0
          ? new Date(Date.now() + newTokens.expires_in * 1000).toISOString() : null,
        last_sync_error: null,
      }).eq('id', data.id).eq('access_token', data.access_token).eq('status', 'active')
      if (error) throw error
      return { domain: data.canvas_domain, accessToken: newTokens.access_token, connectionId: data.id }
    } catch (err) {
      if (!(err instanceof CanvasOAuthError) || err.code !== 'GRANT_REJECTED') throw err
      const { error } = await calendarIntegrations(supabase)
        .update({ status: 'expired', last_sync_error: err.message })
        .eq('id', data.id).eq('access_token', data.access_token).eq('status', 'active')
      if (error) throw error
      return null
    }
  }

  return { domain: data.canvas_domain, accessToken: data.access_token, connectionId: data.id }
}

// ── Error type ───────────────────────────────────────────────────────────────

export class CanvasOAuthError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'CanvasOAuthError'
  }
}
