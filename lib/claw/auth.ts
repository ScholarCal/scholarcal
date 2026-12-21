/**
 * Claw request authentication glue: AIT verification (registry keys +
 * revocation lookup) followed by proof-of-possession and nonce replay
 * protection. Runs without a Supabase session — callers pass a
 * service-role client; every downstream query must therefore filter by
 * the authenticated identity explicitly.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { verifyAit, AitVerificationError, type AitClaims } from './ait'
import { verifyPop } from './pop'

export type ClawAuthHeaders = {
  authorization: string | null
  timestamp: string | null
  nonce: string | null
  bodySha256: string | null
  proof: string | null
}

export type ClawAuthResult =
  | { ok: true; claims: AitClaims }
  | { ok: false; status: number; error: string }

export function extractClawHeaders(headers: Headers): ClawAuthHeaders {
  return {
    authorization: headers.get('authorization'),
    timestamp: headers.get('x-claw-timestamp'),
    nonce: headers.get('x-claw-nonce'),
    bodySha256: headers.get('x-claw-body-sha256'),
    proof: headers.get('x-claw-proof'),
  }
}

export async function authenticateClawRequest(input: {
  db: SupabaseClient
  registryKeys: Array<{ kid: string; x: string }>
  method: string
  pathWithQuery: string
  headers: ClawAuthHeaders
  rawBody: string
  now?: Date
  expectedIssuer?: string
  /** Override for tests; defaults to a claw_revocations lookup. */
  isJtiRevoked?: (jti: string) => Promise<boolean>
}): Promise<ClawAuthResult> {
  const now = input.now ?? new Date()

  const authorization = input.headers.authorization ?? ''
  if (!authorization.startsWith('Claw ')) {
    return { ok: false, status: 401, error: 'MISSING_CLAW_AUTHORIZATION' }
  }
  const jwt = authorization.slice(5).trim()

  let claims: AitClaims
  try {
    claims = await verifyAit({
      jwt,
      registryKeys: input.registryKeys,
      now,
      expectedIssuer: input.expectedIssuer,
    })
  } catch (error) {
    const code = error instanceof AitVerificationError ? error.code : 'INVALID_AIT'
    return { ok: false, status: 401, error: `AIT_${code}` }
  }

  const isRevoked = input.isJtiRevoked
    ? await input.isJtiRevoked(claims.jti)
    : await lookupRevocation(input.db, claims.jti)
  if (isRevoked) {
    return { ok: false, status: 401, error: 'AIT_REVOKED' }
  }

  const pop = verifyPop({
    method: input.method,
    pathWithQuery: input.pathWithQuery,
    timestamp: input.headers.timestamp,
    nonce: input.headers.nonce,
    bodySha256Header: input.headers.bodySha256,
    proof: input.headers.proof,
    rawBody: input.rawBody,
    agentPublicKey: claims.cnf.jwk.x,
    now,
  })
  if (!pop.ok) {
    return { ok: false, status: 401, error: pop.error }
  }

  // Nonce replay protection: the (agentDid, nonce) pair must be new.
  const { error: nonceError } = await (input.db as any)
    .from('claw_request_nonces')
    .insert({ agent_did: claims.sub, nonce: input.headers.nonce })
  if (nonceError) {
    const isDuplicate =
      String(nonceError.code) === '23505' ||
      /duplicate key/i.test(String(nonceError.message ?? ''))
    return {
      ok: false,
      status: isDuplicate ? 401 : 503,
      error: isDuplicate ? 'NONCE_REUSED' : 'NONCE_STORE_UNAVAILABLE',
    }
  }

  return { ok: true, claims }
}

async function lookupRevocation(db: SupabaseClient, jti: string): Promise<boolean> {
  const { data } = await (db as any)
    .from('claw_revocations')
    .select('jti')
    .eq('jti', jti)
    .maybeSingle()
  return data != null
}
