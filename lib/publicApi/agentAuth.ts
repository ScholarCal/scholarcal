import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'

export type AgentScope = 'agent:read' | 'agent:write'

export type AgentPrincipal = {
  /** Service-role client: RLS is bypassed, so every query MUST filter by userId (API-001). */
  db: SupabaseClient
  userId: string
  keyId?: string
  scopes: string[]
}

export type AgentAuthResult =
  | { ok: true; principal: AgentPrincipal }
  | { ok: false; response: NextResponse }

/**
 * The public-route API-key gate shared by the agent calendar/event routes.
 * Same contract and error strings as the existing /api/public/v1 routes:
 * 401 for a missing/invalid/expired/revoked key, 403 for a missing scope.
 */
export async function authenticateAgentKey(request: Request, scope: AgentScope): Promise<AgentAuthResult> {
  const db = createAdminClient() as unknown as SupabaseClient
  const key = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!key) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 }),
    }
  }
  if (!requireScope(key.scopes, scope)) {
    return {
      ok: false,
      response: NextResponse.json({ error: `Insufficient scopes: ${scope} required` }, { status: 403 }),
    }
  }
  return { ok: true, principal: { db, keyId: key.keyId, userId: key.userId, scopes: key.scopes } }
}
