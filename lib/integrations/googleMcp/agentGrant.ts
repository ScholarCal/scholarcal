import { googleAgentClientCredentials } from './config'
import { decryptGoogleAgentToken, encryptGoogleAgentToken } from './tokenCrypto'

/**
 * The owner's grant to ScholarCal's agent OAuth client (SEC-015).
 *
 * Kept apart from calendar_integrations on purpose: that table's rows drive
 * calendar sync, which stays on the ordinary client, and Google wants agent
 * access to come from a client marked as an AI agent. Only server code reads
 * this table (service role); every query filters by user_id. The tokens are
 * stored encrypted under GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY (SEC-002).
 */
export type GoogleAgentGrant = {
  userId: string
  accessToken: string | null
  refreshToken: string | null
  tokenExpiresAt: string | null
  scopes: string[]
  status: 'active' | 'expired' | 'revoked'
}

export interface GoogleAgentGrantRepository {
  find(userId: string): Promise<GoogleAgentGrant | null>
  save(grant: GoogleAgentGrant): Promise<void>
  /** Removes the grant after revocation and returns what was stored. */
  remove(userId: string): Promise<GoogleAgentGrant | null>
}

type GrantRow = {
  user_id: string
  access_token: string | null
  refresh_token: string | null
  token_expires_at: string | null
  scopes: string[] | null
  status: GoogleAgentGrant['status']
}

const COLUMNS = 'user_id,access_token,refresh_token,token_expires_at,scopes,status'

type Env = Record<string, string | undefined>

/**
 * A token that no longer decrypts (the key changed, or a row written before
 * encryption) reads as missing, so the owner is asked to grant again instead
 * of every agent call failing.
 */
function openToken(value: string | null, env: Env): string | null {
  if (!value) return null
  try {
    return decryptGoogleAgentToken(value, env)
  } catch {
    return null
  }
}

function sealToken(value: string | null, env: Env): string | null {
  return value ? encryptGoogleAgentToken(value, env) : null
}

function fromRow(row: GrantRow, env: Env): GoogleAgentGrant {
  return {
    userId: row.user_id,
    accessToken: openToken(row.access_token, env),
    refreshToken: openToken(row.refresh_token, env),
    tokenExpiresAt: row.token_expires_at,
    scopes: row.scopes ?? [],
    status: row.status,
  }
}

export class SupabaseGoogleAgentGrantRepository implements GoogleAgentGrantRepository {
  constructor(
    private readonly db: { from(table: string): any },
    private readonly env: Env = process.env,
  ) {}
  private get table() { return this.db.from('google_agent_grants') }

  async find(userId: string) {
    const { data, error } = await this.table.select(COLUMNS).eq('user_id', userId).maybeSingle()
    if (error) throw new Error(`google agent grant lookup: ${error.message ?? 'database error'}`)
    return data ? fromRow(data as GrantRow, this.env) : null
  }

  async save(grant: GoogleAgentGrant) {
    const { error } = await this.table.upsert({
      user_id: grant.userId,
      access_token: sealToken(grant.accessToken, this.env),
      refresh_token: sealToken(grant.refreshToken, this.env),
      token_expires_at: grant.tokenExpiresAt,
      scopes: grant.scopes,
      status: grant.status,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    if (error) throw new Error(`google agent grant save: ${error.message ?? 'database error'}`)
  }

  async remove(userId: string) {
    const { data, error } = await this.table.delete().eq('user_id', userId).select(COLUMNS)
    if (error) throw new Error(`google agent grant delete: ${error.message ?? 'database error'}`)
    const row = Array.isArray(data) ? data[0] : data
    return row ? fromRow(row as GrantRow, this.env) : null
  }
}

const REFRESH_WINDOW_MS = 5 * 60 * 1000

/** Keeps the agent grant's access token current, using the agent client's credentials. */
export class GoogleAgentTokens {
  private current: GoogleAgentGrant

  constructor(
    grant: GoogleAgentGrant,
    private readonly grants: GoogleAgentGrantRepository,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {
    this.current = grant
  }

  get grant(): GoogleAgentGrant {
    return this.current
  }

  async accessToken(options: { force?: boolean } = {}): Promise<string> {
    const expiresAt = Date.parse(this.current.tokenExpiresAt ?? '')
    const fresh = this.current.accessToken && Number.isFinite(expiresAt) && Date.now() < expiresAt - REFRESH_WINDOW_MS
    if (fresh && !options.force) return this.current.accessToken as string
    return this.refresh()
  }

  private async refresh(): Promise<string> {
    const credentials = googleAgentClientCredentials(this.env)
    if (!credentials) throw new Error('GOOGLE_AGENT_CLIENT_NOT_CONFIGURED')
    if (!this.current.refreshToken) {
      await this.grants.save({ ...this.current, status: 'expired' })
      throw new Error('GOOGLE_AGENT_CONSENT_REQUIRED')
    }
    const response = await this.fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: this.current.refreshToken,
        grant_type: 'refresh_token',
      }),
    })
    if (!response.ok) {
      const failure = await response.json().catch(() => ({})) as { error?: string }
      if (failure.error === 'invalid_grant') {
        // The owner revoked the agent client at Google, or the grant aged out.
        await this.grants.save({ ...this.current, accessToken: null, status: 'expired' })
        throw new Error('GOOGLE_AGENT_CONSENT_REQUIRED')
      }
      throw new Error(`GOOGLE_AGENT_TOKEN_REFRESH_FAILED:${response.status}`)
    }
    const data = await response.json() as { access_token?: string; expires_in?: number; refresh_token?: string }
    if (!data.access_token) throw new Error('GOOGLE_AGENT_TOKEN_REFRESH_INVALID_RESPONSE')
    this.current = {
      ...this.current,
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? this.current.refreshToken,
      tokenExpiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null,
      status: 'active',
    }
    await this.grants.save(this.current)
    return data.access_token
  }
}

/** Revokes a token at Google. An already invalid token needs no further revocation. */
export async function revokeGoogleToken(token: string | null | undefined, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!token) return
  const response = await fetchImpl('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  })
  if (response.ok) return
  const failure = await response.json().catch(() => ({})) as { error?: string }
  if (response.status === 400 && failure.error === 'invalid_token') return
  throw new Error('Google did not confirm token revocation. Retry disconnecting Google.')
}
