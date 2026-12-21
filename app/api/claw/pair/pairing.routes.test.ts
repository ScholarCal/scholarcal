import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRegistryJwk } from '@/lib/claw/registryKeys'
import { generateClawKeypair } from '@/lib/claw/keys'
import { issueAit } from '@/lib/claw/ait'
import { verifyPairingTicket } from '@/lib/claw/pairing'
import {
  createFakeClawDb,
  setupRegistryEnv,
  signedClawRequest,
  type FakeOp,
} from '../testHarness'

const registry = generateRegistryJwk()
const initiator = generateClawKeypair()
const responder = generateClawKeypair()

const INITIATOR_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYC1'
const INITIATOR_OWNER = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYC2'
const RESPONDER_DID = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYD1'
const RESPONDER_OWNER = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYD2'

let fake: { db: any; ops: FakeOp[] }
let identities: Record<string, { did: string; owner_did: string; name: string; status: string; user_id: string }>

vi.mock('@/lib/claw/serverDb', () => ({
  getClawServiceDb: () => fake.db,
}))

import { POST as startPost } from './start/route'
import { POST as confirmPost } from './confirm/route'

function buildDb() {
  return createFakeClawDb((table, op, filters) => {
    if (table === 'claw_revocations') return { data: null, error: null }
    if (table === 'claw_request_nonces') return { data: null, error: null }
    if (table === 'claw_agent_identities') {
      const did = filters.find(([, column]) => column === 'did')?.[2] as string
      return { data: identities[did] ?? null, error: null }
    }
    if (table === 'claw_agent_pairs' && op === 'upsert') {
      return { data: null, error: null }
    }
    return { data: null, error: null }
  })
}

async function aitFor(did: string, ownerDid: string, keypair: { publicKey: string }) {
  return issueAit({
    registryJwk: registry.jwk,
    kid: 'scholarcal-reg-1',
    issuer: 'https://scholarcal.com',
    agentDid: did,
    ownerDid,
    name: 'agent',
    framework: 'scholarcal',
    agentPublicKey: keypair.publicKey,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setupRegistryEnv(registry.jwk)
  fake = buildDb()
  identities = {
    [INITIATOR_DID]: {
      did: INITIATOR_DID,
      owner_did: INITIATOR_OWNER,
      name: 'kai',
      status: 'active',
      user_id: 'user-initiator',
    },
    [RESPONDER_DID]: {
      did: RESPONDER_DID,
      owner_did: RESPONDER_OWNER,
      name: 'scholar',
      status: 'active',
      user_id: 'user-responder',
    },
  }
})

describe('pairing ceremony routes', () => {
  it('TC-PR-01: start issues a verifiable ticket carrying the initiator profile', async () => {
    const request = signedClawRequest({
      ait: await aitFor(INITIATOR_DID, INITIATOR_OWNER, initiator),
      keypair: initiator,
      path: '/api/claw/pair/start',
      body: { humanName: 'Ethan', contactEmail: 'ethan@example.com' },
    })

    const res = await startPost(request)
    const body = await res.json()

    expect(res.status).toBe(200)
    const claims = await verifyPairingTicket({
      ticket: body.ticket,
      proxyKeys: [{ kid: 'scholarcal-reg-1', x: registry.jwk.x }],
    })
    expect(claims.initiator).toMatchObject({ did: INITIATOR_DID, agentName: 'kai', humanName: 'Ethan', contactEmail: 'ethan@example.com' })
  })

  it('TC-PR-02: start rejects agents whose AIT owner does not own the identity', async () => {
    identities[INITIATOR_DID].owner_did = 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYZ9'

    const request = signedClawRequest({
      ait: await aitFor(INITIATOR_DID, INITIATOR_OWNER, initiator),
      keypair: initiator,
      path: '/api/claw/pair/start',
      body: { humanName: 'Ethan', contactEmail: 'ethan@example.com' },
    })

    const res = await startPost(request)
    expect(res.status).toBe(403)
  })

  it('TC-PR-03: confirm stores both directions when both agents are local', async () => {
    const startRequest = signedClawRequest({
      ait: await aitFor(INITIATOR_DID, INITIATOR_OWNER, initiator),
      keypair: initiator,
      path: '/api/claw/pair/start',
      body: { humanName: 'Ethan', contactEmail: 'ethan@example.com' },
    })
    const { ticket } = await (await startPost(startRequest)).json()

    const confirmRequest = signedClawRequest({
      ait: await aitFor(RESPONDER_DID, RESPONDER_OWNER, responder),
      keypair: responder,
      path: '/api/claw/pair/confirm',
      body: { ticket, humanName: 'Jordan', contactEmail: 'jordan@example.com' },
    })

    const res = await confirmPost(confirmRequest)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ paired: true, localDid: RESPONDER_DID })

    const upsert = fake.ops.find((o) => o.table === 'claw_agent_pairs' && o.op === 'upsert')
    const rows = upsert?.payload.value as Array<Record<string, unknown>>
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ local_did: RESPONDER_DID, peer_did: INITIATOR_DID })
    expect(rows[1]).toMatchObject({ local_did: INITIATOR_DID, peer_did: RESPONDER_DID })
  })

  it('TC-PR-04: confirm rejects garbage tickets', async () => {
    const confirmRequest = signedClawRequest({
      ait: await aitFor(RESPONDER_DID, RESPONDER_OWNER, responder),
      keypair: responder,
      path: '/api/claw/pair/confirm',
      body: { ticket: 'not-a-ticket', humanName: 'Jordan', contactEmail: 'jordan@example.com' },
    })

    const res = await confirmPost(confirmRequest)
    expect(res.status).toBe(400)
  })

  it('TC-PR-05: an agent cannot pair with itself', async () => {
    const startRequest = signedClawRequest({
      ait: await aitFor(INITIATOR_DID, INITIATOR_OWNER, initiator),
      keypair: initiator,
      path: '/api/claw/pair/start',
      body: { humanName: 'Ethan', contactEmail: 'ethan@example.com' },
    })
    const { ticket } = await (await startPost(startRequest)).json()

    const confirmRequest = signedClawRequest({
      ait: await aitFor(INITIATOR_DID, INITIATOR_OWNER, initiator),
      keypair: initiator,
      path: '/api/claw/pair/confirm',
      body: { ticket, humanName: 'Ethan', contactEmail: 'ethan@example.com' },
    })

    const res = await confirmPost(confirmRequest)
    expect(res.status).toBe(400)
  })
})
