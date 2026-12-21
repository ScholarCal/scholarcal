import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRegistryJwk } from '@/lib/claw/registryKeys'
import { generateClawKeypair } from '@/lib/claw/keys'
import { issueAit } from '@/lib/claw/ait'
import {
  createFakeClawDb,
  setupRegistryEnv,
  signedClawRequest,
  type FakeOp,
} from '../../testHarness'

const registry = generateRegistryJwk()
const sender = generateClawKeypair()

const SENDER_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYA1'
const SENDER_OWNER = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYA2'
const RECIPIENT_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYB1'

let fake: { db: any; ops: FakeOp[] }
let paired = true
let recipientExists = true
let recentFromSender = 0
let countFails = false
let countSequence: Array<number | null> = []

vi.mock('@/lib/claw/serverDb', () => ({
  getClawServiceDb: () => fake.db,
}))

import { POST } from './route'

function buildDb() {
  return createFakeClawDb((table, op, filters) => {
    if (table === 'claw_revocations') return { data: null, error: null }
    if (table === 'claw_request_nonces') return { data: null, error: null }
    if (table === 'claw_agent_identities') {
      const didFilter = filters.find(([, column]) => column === 'did')?.[2]
      if (didFilter === RECIPIENT_DID && recipientExists) {
        return { data: { did: RECIPIENT_DID, user_id: 'recipient-user', status: 'active' }, error: null }
      }
      return { data: null, error: null }
    }
    if (table === 'claw_agent_pairs') {
      return { data: paired ? { id: 'pair-1', status: 'active' } : null, error: null }
    }
    if (table === 'claw_messages' && op === 'count') {
      if (countSequence.length > 0) {
        const next = countSequence.shift()!
        return next === null ? { count: null, error: { message: 'boom' } } : { count: next, error: null }
      }
      return countFails ? { count: null, error: { message: 'boom' } } : { count: recentFromSender, error: null }
    }
    if (table === 'claw_messages' && op === 'insert') {
      return { data: { id: 'msg-1' }, error: null }
    }
    return { data: null, error: null }
  })
}

async function makeAit() {
  return issueAit({
    registryJwk: registry.jwk,
    kid: 'scholarcal-reg-1',
    issuer: 'https://scholarcal.com',
    agentDid: SENDER_DID,
    ownerDid: SENDER_OWNER,
    name: 'kai',
    framework: 'openclaw',
    agentPublicKey: sender.publicKey,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setupRegistryEnv(registry.jwk)
  fake = buildDb()
  paired = true
  recipientExists = true
  recentFromSender = 0
  countFails = false
  countSequence = []
})

describe('POST /api/claw/hooks/agent', () => {
  it('TC-CH-01: delivers a signed message from a paired agent → 202', async () => {
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: { kind: 'meeting_proposal', title: 'Study sync' } },
    })

    const res = await POST(request)
    const body = await res.json()

    expect(res.status).toBe(202)
    expect(body).toMatchObject({ accepted: true, id: 'msg-1' })

    const messageInsert = fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'insert')
    expect(messageInsert?.payload).toMatchObject({
      user_id: 'recipient-user',
      from_did: SENDER_DID,
      to_did: RECIPIENT_DID,
      verified: true,
    })
  })

  it('TC-CH-02: rejects unpaired senders with 403 even with a valid identity', async () => {
    paired = false
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(403)
    expect(fake.ops.find((o) => o.table === 'claw_messages')).toBeUndefined()
  })

  it('TC-CH-03: unknown recipient → 404', async () => {
    recipientExists = false
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(404)
  })

  it('TC-CH-04: rejects a signature from the wrong key → 401', async () => {
    const impostor = generateClawKeypair()
    const request = signedClawRequest({
      ait: await makeAit(), // AIT binds the real sender key
      keypair: impostor, // …but the request is signed by someone else
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('INVALID_SIGNATURE')
  })

  it('TC-CH-05: rejects unsigned requests → 401', async () => {
    const request = new Request('https://scholarcal.com/api/claw/hooks/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ toAgentDid: RECIPIENT_DID, payload: {} }),
    })

    const res = await POST(request)

    expect(res.status).toBe(401)
  })

  it('TC-CH-06: a sender over 30 messages in the last hour gets 429 and nothing is stored (AGT-016)', async () => {
    recentFromSender = 30
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('3600')
    expect(fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'insert')).toBeUndefined()
  })

  it('TC-CH-07: rate limit fails closed when the count cannot be read (AGT-016)', async () => {
    countFails = true
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(503)
    expect(fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'insert')).toBeUndefined()
  })

  it('TC-CH-08: a delivery deletes the recipient\'s messages older than 7 days (AGT-016)', async () => {
    const before = Date.now()
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(202)
    const del = fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'delete')
    expect(del?.filters).toContainEqual(['eq', 'user_id', 'recipient-user'])
    const cutoff = del?.filters.find(([kind, column]) => kind === 'lt' && column === 'created_at')?.[2] as string
    const ageMs = before - new Date(cutoff).getTime()
    expect(Math.abs(ageMs - 7 * 86_400_000)).toBeLessThan(60_000)
  })

  it('TC-CH-09: when an overlapping delivery pushes the sender over 30, this one is removed and gets 429 (AGT-016)', async () => {
    countSequence = [29, 31] // passed the first check, but another delivery landed at the same time
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(429)
    const undo = fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'delete' && o.filters.some(([, column]) => column === 'id'))
    expect(undo?.filters).toContainEqual(['eq', 'id', 'msg-1'])
  })

  it('TC-CH-10: the 30th message in the hour is accepted (AGT-016)', async () => {
    countSequence = [29, 30]
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(202)
    expect(fake.ops.find((o) => o.op === 'delete' && o.filters.some(([, column]) => column === 'id'))).toBeUndefined()
  })

  it('TC-CH-13: if the recount after storing cannot be read, the message is removed and the sender gets 503 (AGT-016)', async () => {
    countSequence = [10, null]
    const request = signedClawRequest({
      ait: await makeAit(),
      keypair: sender,
      path: '/api/claw/hooks/agent',
      body: { toAgentDid: RECIPIENT_DID, payload: {} },
    })

    const res = await POST(request)

    expect(res.status).toBe(503)
    const undo = fake.ops.find((o) => o.table === 'claw_messages' && o.op === 'delete' && o.filters.some(([, column]) => column === 'id'))
    expect(undo?.filters).toContainEqual(['eq', 'id', 'msg-1'])
  })
})
