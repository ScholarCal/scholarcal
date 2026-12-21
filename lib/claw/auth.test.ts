import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRegistryJwk } from './registryKeys'
import { generateClawKeypair, signBytes } from './keys'
import { buildCanonicalRequest, sha256Base64url } from './canonical'
import { issueAit } from './ait'
import { authenticateClawRequest } from './auth'

const registry = generateRegistryJwk()
const agent = generateClawKeypair()
const NOW = new Date('2026-07-11T15:00:00.000Z')
const REGISTRY_KEYS = [{ kid: 'reg-1', x: registry.jwk.x }]

const AGENT_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5'
const OWNER_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU6'

async function makeAit() {
  return issueAit({
    registryJwk: registry.jwk,
    kid: 'reg-1',
    issuer: 'https://scholarcal.com',
    agentDid: AGENT_DID,
    ownerDid: OWNER_DID,
    name: 'kai',
    framework: 'openclaw',
    agentPublicKey: agent.publicKey,
    now: NOW,
  })
}

function makeSignedHeaders(ait: string, body: string, overrides: Record<string, string | null> = {}) {
  const timestamp = String(Math.floor(NOW.getTime() / 1000))
  const nonce = overrides.nonce ?? `nonce-${Math.random().toString(36).slice(2)}`
  const bodySha256 = sha256Base64url(body)
  const canonical = buildCanonicalRequest({
    method: 'POST',
    pathWithQuery: '/api/claw/hooks/agent',
    timestamp: Number(timestamp),
    nonce,
    bodySha256,
  })
  return {
    authorization: `Claw ${ait}`,
    timestamp,
    nonce,
    bodySha256,
    proof: signBytes(new TextEncoder().encode(canonical), agent),
    ...overrides,
  }
}

function createDbMock(opts: { revokedJtis?: string[]; nonceConflict?: boolean } = {}) {
  const from = vi.fn((table: string) => {
    if (table === 'claw_revocations') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn((_c: string, jti: string) => ({
            maybeSingle: vi.fn(async () => ({
              data: opts.revokedJtis?.includes(jti) ? { jti } : null,
              error: null,
            })),
          })),
        })),
      }
    }
    if (table === 'claw_request_nonces') {
      return {
        insert: vi.fn(async () => ({
          error: opts.nonceConflict
            ? { code: '23505', message: 'duplicate key value violates unique constraint' }
            : null,
        })),
      }
    }
    throw new Error(`unexpected table ${table}`)
  })
  return { from } as any
}

beforeEach(() => vi.clearAllMocks())

describe('authenticateClawRequest', () => {
  it('TC-CA-10: accepts a fully signed request and returns the claims', async () => {
    const ait = await makeAit()
    const body = JSON.stringify({ hello: 'world' })

    const result = await authenticateClawRequest({
      db: createDbMock(),
      registryKeys: REGISTRY_KEYS,
      method: 'POST',
      pathWithQuery: '/api/claw/hooks/agent',
      headers: makeSignedHeaders(ait, body),
      rawBody: body,
      now: NOW,
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.claims.sub).toBe(AGENT_DID)
      expect(result.claims.ownerDid).toBe(OWNER_DID)
    }
  })

  it('TC-CA-11: rejects a missing or non-Claw Authorization header', async () => {
    const body = '{}'
    const result = await authenticateClawRequest({
      db: createDbMock(),
      registryKeys: REGISTRY_KEYS,
      method: 'POST',
      pathWithQuery: '/api/claw/hooks/agent',
      headers: { authorization: 'Bearer whatever', timestamp: null, nonce: null, bodySha256: null, proof: null },
      rawBody: body,
      now: NOW,
    })
    expect(result).toMatchObject({ ok: false, status: 401 })
  })

  it('TC-CA-12: rejects revoked AITs', async () => {
    const ait = await makeAit()
    const body = '{}'

    const result = await authenticateClawRequest({
      db: createDbMock({ revokedJtis: ['*'] }),
      registryKeys: REGISTRY_KEYS,
      method: 'POST',
      pathWithQuery: '/api/claw/hooks/agent',
      headers: makeSignedHeaders(ait, body),
      rawBody: body,
      now: NOW,
      isJtiRevoked: async () => true,
    })

    expect(result).toMatchObject({ ok: false, status: 401, error: 'AIT_REVOKED' })
  })

  it('TC-CA-13: rejects a tampered body (PoP failure)', async () => {
    const ait = await makeAit()
    const body = JSON.stringify({ hello: 'world' })

    const result = await authenticateClawRequest({
      db: createDbMock(),
      registryKeys: REGISTRY_KEYS,
      method: 'POST',
      pathWithQuery: '/api/claw/hooks/agent',
      headers: makeSignedHeaders(ait, body),
      rawBody: '{"hello":"tampered"}',
      now: NOW,
    })

    expect(result).toMatchObject({ ok: false, status: 401, error: 'BODY_HASH_MISMATCH' })
  })

  it('TC-CA-14: rejects nonce replays', async () => {
    const ait = await makeAit()
    const body = '{}'

    const result = await authenticateClawRequest({
      db: createDbMock({ nonceConflict: true }),
      registryKeys: REGISTRY_KEYS,
      method: 'POST',
      pathWithQuery: '/api/claw/hooks/agent',
      headers: makeSignedHeaders(ait, body),
      rawBody: body,
      now: NOW,
    })

    expect(result).toMatchObject({ ok: false, status: 401, error: 'NONCE_REUSED' })
  })
})
