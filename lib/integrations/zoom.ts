import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

const ZOOM_API_BASE = 'https://api.zoom.us/v2'
const TOKEN_PREFIX = 'zoom:v1'

type DbClient = SupabaseClient<any>

export type ZoomConnection = {
  id: string
  userId: string
  zoomUserId: string
  zoomAccountId: string | null
  email: string | null
  scopes: string[]
  accessToken: string
  refreshToken: string
  expiresAt: string
}

function encryptionKey(): Buffer {
  const secret = process.env.ZOOM_TOKEN_ENCRYPTION_KEY?.trim()
  if (!secret) throw new Error('ZOOM_TOKEN_ENCRYPTION_KEY is not configured')
  // Hashing permits standard secret-manager strings while always producing an
  // AES-256 key. Changing this value invalidates all saved Zoom connections.
  return createHash('sha256').update(secret, 'utf8').digest()
}

export function encryptZoomToken(value: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [TOKEN_PREFIX, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function decryptZoomToken(value: string): string {
  const [prefix, iv, tag, ciphertext] = value.split('.')
  if (prefix !== TOKEN_PREFIX || !iv || !tag || !ciphertext) {
    throw new Error('Invalid encrypted Zoom token')
  }
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

function basicCredentials(): string {
  const clientId = process.env.ZOOM_CLIENT_ID
  const clientSecret = process.env.ZOOM_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('Zoom OAuth is not configured')
  return Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
}

async function tokenRequest(params: URLSearchParams) {
  const response = await fetch('https://zoom.us/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicCredentials()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(`ZOOM_TOKEN_REQUEST_FAILED:${response.status}:${detail.slice(0, 200)}`)
  }
  return response.json() as Promise<{
    access_token: string
    refresh_token: string
    expires_in: number
    scope?: string
  }>
}

export function zoomRedirectUri(origin?: string): string {
  const configured = process.env.ZOOM_REDIRECT_URI?.trim()
  if (configured) return configured
  const base = (process.env.NEXT_PUBLIC_APP_URL?.trim() || origin || 'https://scholarcal.com').replace(/\/$/, '')
  return `${base}/api/integrations/zoom/oauth/callback`
}

export async function exchangeZoomCode(code: string, redirectUri: string) {
  return tokenRequest(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }))
}

export async function fetchZoomMe(accessToken: string) {
  const response = await fetch(`${ZOOM_API_BASE}/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new Error(`ZOOM_PROFILE_FAILED:${response.status}`)
  return response.json() as Promise<{ id: string; account_id?: string; email?: string; first_name?: string; last_name?: string }>
}

export async function saveZoomConnection(db: DbClient, input: {
  userId: string
  accessToken: string
  refreshToken: string
  expiresIn: number
  scopes?: string
  profile: { id: string; account_id?: string; email?: string; first_name?: string; last_name?: string }
}) {
  const scopes = Array.from(new Set((input.scopes ?? '').split(/[\s,]+/).filter(Boolean)))
  const { error } = await db.from('calendar_integrations').upsert({
    user_id: input.userId,
    user_email: input.profile.email ?? null,
    provider: 'zoom',
    status: 'active',
    access_token: encryptZoomToken(input.accessToken),
    refresh_token: encryptZoomToken(input.refreshToken),
    token_expires_at: new Date(Date.now() + Math.max(0, input.expiresIn) * 1000).toISOString(),
    scopes,
    provider_metadata: {
      zoomUserId: input.profile.id,
      zoomAccountId: input.profile.account_id ?? null,
      displayName: [input.profile.first_name, input.profile.last_name].filter(Boolean).join(' ') || null,
    },
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,provider' })
  if (error) throw error
}

export async function getZoomConnection(db: DbClient, userId: string): Promise<ZoomConnection | null> {
  const { data, error } = await db.from('calendar_integrations')
    .select('id,user_id,user_email,status,access_token,refresh_token,token_expires_at,scopes,provider_metadata')
    .eq('user_id', userId).eq('provider', 'zoom').maybeSingle()
  if (error) throw error
  if (!data || data.status !== 'active' || !data.access_token || !data.refresh_token || !data.token_expires_at) return null
  const metadata = (data.provider_metadata ?? {}) as Record<string, unknown>
  if (typeof metadata.zoomUserId !== 'string') return null
  return {
    id: data.id,
    userId,
    zoomUserId: metadata.zoomUserId,
    zoomAccountId: typeof metadata.zoomAccountId === 'string' ? metadata.zoomAccountId : null,
    email: data.user_email ?? null,
    scopes: data.scopes ?? [],
    accessToken: decryptZoomToken(data.access_token),
    refreshToken: decryptZoomToken(data.refresh_token),
    expiresAt: data.token_expires_at,
  }
}

export async function ensureFreshZoomToken(db: DbClient, userId: string): Promise<ZoomConnection> {
  const connection = await getZoomConnection(db, userId)
  if (!connection) throw new Error('ZOOM_NOT_CONNECTED')
  if (new Date(connection.expiresAt).getTime() > Date.now() + 60_000) return connection

  try {
    const tokens = await tokenRequest(new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: connection.refreshToken,
    }))
    const expiresAt = new Date(Date.now() + Math.max(0, tokens.expires_in) * 1000).toISOString()
    const { error } = await db.from('calendar_integrations').update({
      access_token: encryptZoomToken(tokens.access_token),
      refresh_token: encryptZoomToken(tokens.refresh_token || connection.refreshToken),
      token_expires_at: expiresAt,
      scopes: tokens.scope ? Array.from(new Set(tokens.scope.split(/[\s,]+/).filter(Boolean))) : connection.scopes,
      status: 'active',
      updated_at: new Date().toISOString(),
    }).eq('id', connection.id).eq('user_id', userId)
    if (error) throw error
    return { ...connection, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || connection.refreshToken, expiresAt }
  } catch (error) {
    await db.from('calendar_integrations').update({ status: 'expired', updated_at: new Date().toISOString() })
      .eq('id', connection.id).eq('user_id', userId)
    throw error
  }
}

export async function createZoomObfToken(db: DbClient, userId: string): Promise<string> {
  const connection = await ensureFreshZoomToken(db, userId)
  const response = await fetch(`${ZOOM_API_BASE}/users/${encodeURIComponent(connection.zoomUserId)}/token?type=onbehalf`, {
    headers: { Authorization: `Bearer ${connection.accessToken}` },
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(`ZOOM_OBF_TOKEN_FAILED:${response.status}:${detail.slice(0, 200)}`)
  }
  const data = await response.json() as { token?: string }
  if (!data.token) throw new Error('ZOOM_OBF_TOKEN_MISSING')
  return data.token
}

export async function revokeZoomConnection(db: DbClient, userId: string): Promise<void> {
  const connection = await getZoomConnection(db, userId)
  if (!connection) return
  const response = await fetch('https://zoom.us/oauth/revoke', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicCredentials()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ token: connection.accessToken }),
  })
  if (!response.ok && response.status !== 400 && response.status !== 404) {
    throw new Error(`ZOOM_REVOKE_FAILED:${response.status}`)
  }
}
