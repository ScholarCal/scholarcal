/**
 * Test-only helpers for Claw route tests. Not imported by any route, so it
 * never enters the app bundle.
 */

import { signBytes, type ClawKeypair } from '@/lib/claw/keys'
import { buildCanonicalRequest, sha256Base64url } from '@/lib/claw/canonical'
import type { RegistryJwk } from '@/lib/claw/registryKeys'

export function setupRegistryEnv(jwk: RegistryJwk) {
  process.env.CLAW_REGISTRY_PRIVATE_JWK = JSON.stringify(jwk)
  process.env.CLAW_REGISTRY_KID = 'scholarcal-reg-1'
  process.env.CLAW_REGISTRY_HOST = 'scholarcal.com'
  process.env.CLAW_REGISTRY_ISSUER = 'https://scholarcal.com'
}

export type FakeOp = { table: string; op: string; payload?: any; filters: Array<[string, string, unknown]> }

/**
 * Chainable fake Supabase client. `handler(table, op, filters, payload)`
 * decides what each awaited query resolves to; all writes are recorded.
 */
export function createFakeClawDb(
  handler: (table: string, op: string, filters: Array<[string, string, unknown]>, payload?: any) => any,
) {
  const ops: FakeOp[] = []

  const from = (table: string) => {
    const filters: Array<[string, string, unknown]> = []
    let op = 'select'
    let payload: any

    const resolve = () => {
      const result = handler(table, op, filters, payload)
      return result ?? { data: null, error: null }
    }

    const builder: any = {
      select: (_columns?: string, options?: { head?: boolean }) => {
        if (options?.head) op = 'count'
        return builder
      },
      gte: (column: string, value: unknown) => {
        filters.push(['gte', column, value])
        return builder
      },
      lt: (column: string, value: unknown) => {
        filters.push(['lt', column, value])
        return builder
      },
      delete: () => {
        op = 'delete'
        ops.push({ table, op, filters })
        return builder
      },
      order: () => builder,
      limit: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push(['eq', column, value])
        return builder
      },
      insert: (value: any) => {
        op = 'insert'
        payload = value
        ops.push({ table, op, payload, filters })
        return builder
      },
      update: (value: any) => {
        op = 'update'
        payload = value
        ops.push({ table, op, payload, filters })
        return builder
      },
      upsert: (value: any, options?: any) => {
        op = 'upsert'
        payload = { value, options }
        ops.push({ table, op, payload, filters })
        return builder
      },
      maybeSingle: async () => resolve(),
      single: async () => resolve(),
      then: (onFulfilled: any) => Promise.resolve(resolve()).then(onFulfilled),
    }
    return builder
  }

  return { db: { from } as any, ops }
}

/** Build a fully Claw-signed Request for a route handler. */
export function signedClawRequest(input: {
  ait: string
  keypair: ClawKeypair
  method?: string
  path: string
  body: unknown
  nonce?: string
  timestamp?: number
}): Request {
  const method = input.method ?? 'POST'
  const rawBody = JSON.stringify(input.body)
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000)
  const nonce = input.nonce ?? `nonce-${Math.random().toString(36).slice(2)}`
  const bodySha256 = sha256Base64url(rawBody)
  const canonical = buildCanonicalRequest({
    method,
    pathWithQuery: input.path,
    timestamp,
    nonce,
    bodySha256,
  })
  const proof = signBytes(new TextEncoder().encode(canonical), input.keypair)

  return new Request(`https://scholarcal.com${input.path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Claw ${input.ait}`,
      'x-claw-timestamp': String(timestamp),
      'x-claw-nonce': nonce,
      'x-claw-body-sha256': bodySha256,
      'x-claw-proof': proof,
    },
    body: rawBody,
  })
}
