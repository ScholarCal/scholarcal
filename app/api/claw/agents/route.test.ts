import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRegistryJwk } from '@/lib/claw/registryKeys'
import { generateClawKeypair } from '@/lib/claw/keys'
import { verifyAit } from '@/lib/claw/ait'
import { createFakeClawDb, setupRegistryEnv, type FakeOp } from '../testHarness'

const registry = generateRegistryJwk()

const mockGetUser = vi.fn()
let sessionFake: { db: any; ops: FakeOp[] }
let serviceFake: { db: any; ops: FakeOp[] }

vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({ auth: { getUser: mockGetUser }, from: (table: string) => sessionFake.db.from(table) }),
}))
vi.mock('@/lib/claw/serverDb', () => ({
  getClawServiceDb: () => serviceFake.db,
}))

import { POST } from './route'

function buildSessionDb() {
  return createFakeClawDb((table, op) => {
    if (table === 'claw_agent_identities' && op === 'select') {
      return { data: [], error: null } // no prior identities → new owner DID
    }
    if (table === 'claw_agent_identities' && op === 'insert') {
      return {
        data: {
          id: 'identity-1',
          did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYE1',
          owner_did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYE2',
          name: 'kai',
          framework: 'openclaw',
          kind: 'external',
          status: 'active',
        },
        error: null,
      }
    }
    return { data: null, error: null }
  })
}

function makeRequest(body: unknown): Request {
  return new Request('https://scholarcal.com/api/claw/agents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setupRegistryEnv(registry.jwk)
  sessionFake = buildSessionDb()
  serviceFake = createFakeClawDb(() => ({ data: null, error: null }))
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
})

describe('POST /api/claw/agents', () => {
  it('TC-AG-01: registers an external agent and issues a verifiable AIT', async () => {
    const agent = generateClawKeypair()

    const res = await POST(makeRequest({ name: 'kai', framework: 'openclaw', public_key: agent.publicKey }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.identity.did).toMatch(/^did:cdi:scholarcal\.com:/)

    const claims = await verifyAit({
      jwt: body.ait,
      registryKeys: [{ kid: 'scholarcal-reg-1', x: registry.jwk.x }],
    })
    expect(claims.cnf.jwk.x).toBe(agent.publicKey)
    expect(claims.name).toBe('kai')

    const insert = sessionFake.ops.find((o) => o.table === 'claw_agent_identities' && o.op === 'insert')
    expect(insert?.payload).toMatchObject({ user_id: 'user-1', kind: 'external', public_key: agent.publicKey })
    // external agents never get custodied secrets
    expect(serviceFake.ops.find((o) => o.table === 'claw_agent_secrets')).toBeUndefined()
  })

  it('TC-AG-02: provisions a platform agent and custodies the private key', async () => {
    const res = await POST(makeRequest({ name: 'scholar', provision: true }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.ait).toBeTruthy()
    // private key never appears in the response
    expect(JSON.stringify(body)).not.toContain('private')

    const secretInsert = serviceFake.ops.find((o) => o.table === 'claw_agent_secrets' && o.op === 'insert')
    expect(secretInsert?.payload.identity_id).toBe('identity-1')
    expect(typeof secretInsert?.payload.private_key).toBe('string')
  })

  it('TC-AG-03: rejects providing both or neither of public_key/provision', async () => {
    const agent = generateClawKeypair()
    expect((await POST(makeRequest({ name: 'kai' }))).status).toBe(400)
    expect(
      (await POST(makeRequest({ name: 'kai', provision: true, public_key: agent.publicKey }))).status,
    ).toBe(400)
  })

  it('TC-AG-04: rejects malformed public keys', async () => {
    const res = await POST(makeRequest({ name: 'kai', public_key: 'dG9vLXNob3J0' }))
    expect(res.status).toBe(400)
  })

  it('TC-AG-05: unauthenticated → 401', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const res = await POST(makeRequest({ name: 'kai', provision: true }))
    expect(res.status).toBe(401)
  })
})
