import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

export type PersistGoogleOAuthInput = {
  userId: string
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  scope?: string
}

export type PersistGoogleSyncCursorInput = {
  userId: string
  syncCursor: string
  lastSyncAt?: string
}

const OAUTH_SCOPE_DELIMITER = /[\s,]+/

function normalizeScopes(scope?: string): string[] | null {
  if (!scope) return null
  const normalized = Array.from(new Set(scope.split(OAUTH_SCOPE_DELIMITER).map((token) => token.trim()).filter(Boolean)))
  return normalized.length > 0 ? normalized : null
}

export async function persistGoogleOAuthConnection(
  supabase: SupabaseClient<Database>,
  input: PersistGoogleOAuthInput
) {
  const tokenExpiresAt =
    typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt) && input.expiresAt > 0
      ? new Date(input.expiresAt * 1000).toISOString()
      : undefined
  const scopes = normalizeScopes(input.scope)

  const payload: Record<string, unknown> = {
    user_id: input.userId,
    provider: 'google',
    status: 'active',
    access_token: input.accessToken,
  }

  if (scopes) {
    payload.scopes = scopes
  }

  if (tokenExpiresAt) {
    payload.token_expires_at = tokenExpiresAt
  }

  if (typeof input.refreshToken === 'string' && input.refreshToken.trim().length > 0) {
    payload.refresh_token = input.refreshToken.trim()
  }

  const { error } = await supabase
    .from('calendar_integrations')
    .upsert(payload, {
      onConflict: 'user_id,provider',
    })

  if (error) throw error
}

export async function persistGoogleSyncCursor(
  supabase: SupabaseClient<Database>,
  input: PersistGoogleSyncCursorInput
) {
  const rawSyncCursor = input.syncCursor.trim()
  if (!rawSyncCursor) {
    return
  }

  let normalizedSyncCursor = rawSyncCursor

  try {
    const parsed = JSON.parse(rawSyncCursor)

    if (typeof parsed === 'string') {
      const normalizedToken = parsed.trim()
      if (!normalizedToken) {
        return
      }
      normalizedSyncCursor = normalizedToken
    } else if (parsed === null || Array.isArray(parsed)) {
      return
    } else if (parsed && typeof parsed === 'object') {
      const cleaned = Object.entries(parsed as Record<string, unknown>).reduce<Record<string, string>>((acc, [calendarId, token]) => {
        if (typeof token !== 'string') return acc
        const normalizedCalendarId = calendarId.trim()
        if (!normalizedCalendarId) return acc
        const normalizedToken = token.trim()
        if (!normalizedToken) return acc
        acc[normalizedCalendarId] = normalizedToken
        return acc
      }, {})

      if (Object.keys(cleaned).length === 0) {
        return
      }

      normalizedSyncCursor = JSON.stringify(cleaned)
    }
  } catch {
    // Keep raw string as-is when not valid JSON.
  }

  const normalizedLastSyncAt = input.lastSyncAt?.trim()

  const { error } = await supabase
    .from('calendar_integrations')
    .update({
      sync_cursor: normalizedSyncCursor,
      last_sync_at: normalizedLastSyncAt && normalizedLastSyncAt.length > 0 ? normalizedLastSyncAt : new Date().toISOString(),
      status: 'active',
    })
    .eq('user_id', input.userId)
    .eq('provider', 'google')

  if (error) throw error
}
