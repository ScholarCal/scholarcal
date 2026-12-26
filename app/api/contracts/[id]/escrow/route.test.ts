import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { generateClawKeypair, signBytes } from '@/lib/claw/keys'
import { normalize, signingBytes, termsHash, termsInput } from '@/lib/contracts/terms'
import { GET, POST } from './route'

const { rpc, from, auth, reader } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  auth: vi.fn(),
  reader: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc, from }) }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
vi.mock('@/lib/contracts/settlement/reader', () => ({ readEscrow: reader }))

const id = crypto.randomUUID(),
  request_id = crypto.randomUUID()
const sender = crypto.randomUUID(),
  recipient = crypto.randomUUID()
const evm = (n: number) => '0x' + String(n).repeat(40)
const token = evm(1),
  board = evm(2),
  requester = evm(3),
  assignee = evm(4)
const reward = { chain_id: 84532, board, token, request_id, amount: '2000000' }
const terms = normalize(
  termsInput.parse({ task: 'Review', deliverable: 'Link', return_method: 'link', reward }),
  0
)
const terms_hash = termsHash(terms)
const signatures = [sender, recipient].map((signer_user_id) => {
  const key = generateClawKeypair()
  return {
    kind: 'owner',
    signer_user_id,
    terms_hash,
    version: 1,
    public_key: key.publicKey,
    signature: signBytes(signingBytes(request_id, sender, recipient, 1, terms_hash), key),
  }
})
const contract = {
  id,
  sender_user_id: sender,
  recipient_user_id: recipient,
  contract_request_id: request_id,
  state: 'accepted',
  current_version: 1,
  accepted_version: 1,
  revision: 2,
  signatures,
  versions: [{ version: 1, terms, terms_hash }],
  events: [],
}
const wallets = [
  { user_id: sender, wallet_address: requester },
  { user_id: recipient, wallet_address: assignee },
]
const reserve = { action: 'reserve', requester, assignee, revision: 2 }
const reservation_id = crypto.randomUUID()
const tx = '0x' + 'a'.repeat(64)
const row = { chain_id: 84532, version: 1, terms_hash, requester, assignee, reservation_id, funding_tx: tx }
const ctx = { params: Promise.resolve({ id }) }
const req = () => new Request('https://example.invalid/api/contracts/' + id + '/escrow')
const get = async () => (await GET(req(), ctx)).json()
const post = (body: unknown) =>
  POST(
    new Request(req(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    ctx
  )

const query = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  delete: vi.fn().mockReturnThis(),
  in: vi.fn(),
  maybeSingle: vi.fn(),
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'true')
  vi.stubEnv('CONTRACTS_TESTNET_USER_IDS', [sender, recipient].join(','))
  vi.stubEnv('BASE_SEPOLIA_RPC_URL', 'https://private.invalid/secret')
  vi.stubEnv('JOBBOARD_ADDRESS', board)
  vi.stubEnv('ESCROW_TOKEN_ADDRESS', token)
  auth.mockResolvedValue({ user: { id: sender }, authMode: 'cookie' })
  rpc.mockResolvedValue({ data: contract })
  from.mockReturnValue(query)
  query.in.mockResolvedValue({ data: wallets })
  query.maybeSingle.mockResolvedValue({ data: null })
  reader.mockResolvedValue({ status: 'unfunded' })
})
afterEach(() => vi.unstubAllEnvs())

it('TCT-026 denies API keys, unrelated owners, disabled config and unlisted parties before RPC reads', async () => {
  auth.mockResolvedValueOnce({ user: { id: sender }, authMode: 'api_key' })
  expect((await GET(req(), ctx)).status).toBe(401)
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'false')
  expect((await post(reserve)).status).toBe(404)
  expect(rpc).not.toHaveBeenCalled()
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'true')
  vi.stubEnv('CONTRACTS_TESTNET_USER_IDS', sender)
  expect((await GET(req(), ctx)).status).toBe(404)
  rpc.mockResolvedValueOnce({ data: { ...contract, sender_user_id: recipient } })
  expect((await GET(req(), ctx)).status).toBe(404)
  expect(reader).not.toHaveBeenCalled()
})

it('TCT-027 requires the exact accepted version, two owner proofs and unchanged links', async () => {
  for (const change of [
    { accepted_version: null },
    { signatures: signatures.slice(1) },
    { signatures: [signatures[0], { ...signatures[1], kind: 'device' }] },
    { signatures: [signatures[0], { ...signatures[1], signature: 'bad' }] },
    { versions: [{ version: 1, terms: { ...terms, task: 'replacement' }, terms_hash }] },
  ]) {
    rpc.mockResolvedValueOnce({ data: { ...contract, ...change } })
    expect(await get()).toEqual({ status: 'mismatch', actions: [] })
  }
  query.in.mockResolvedValueOnce({ data: [wallets[0]] })
  expect(await get()).toEqual({ status: 'wallets_required', actions: [] })
  query.maybeSingle.mockResolvedValueOnce({ data: { ...row, assignee: evm(8) } })
  expect(await get()).toEqual({ status: 'mismatch', actions: [] })
  expect(reader).not.toHaveBeenCalled()
})

it('TCT-028 reserves only for the signed-in sender and never trusts a pasted job ID', async () => {
  const result = await get()
  expect(result).toMatchObject({
    actions: ['fund'],
    input: { requester, assignee, account: requester, terms: '0x' + terms_hash, amount: '2000000' },
  })
  expect(JSON.stringify(result)).not.toContain('secret')
  expect((await post({ ...reserve, jobId: '1' })).status).toBe(400)
  auth.mockResolvedValueOnce({ user: { id: recipient }, authMode: 'bearer' })
  expect((await post(reserve)).status).toBe(403)
  expect((await post({ ...reserve, assignee: evm(8) })).status).toBe(409)
  expect(query.insert).not.toHaveBeenCalled()
  query.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { reservation_id } })
  expect((await post(reserve)).status).toBe(200)
  expect(query.insert).toHaveBeenCalledWith(
    expect.objectContaining({ requester, assignee, terms_hash, contract_id: id })
  )
  query.maybeSingle.mockResolvedValue({ data: { ...row, funding_tx: null } })
  expect((await post(reserve)).status).toBe(409)
  expect(await get()).toMatchObject({ status: 'pending', actions: [], reservation: reservation_id })
  const submitted = { action: 'submitted', reservation: reservation_id, tx }
  expect((await post(submitted)).status).toBe(200)
  expect(query.update).toHaveBeenCalledWith({ funding_tx: tx })
  expect(query.is).toHaveBeenCalledWith('funding_tx', null)
  expect((await post({ ...submitted, reservation: crypto.randomUUID() })).status).toBe(409)
  query.maybeSingle.mockResolvedValue({ data: row })
  expect((await post(submitted)).status).toBe(200)
  expect(query.update).toHaveBeenCalledTimes(1)
})

it('TCT-028/029 shows actions by role and exact report, distinguishes receipt, confirmation and timeout', async () => {
  const body = 'https://example.invalid/α'
  const digest = '0x' + createHash('sha256').update(body).digest('hex')
  const reported = {
    ...contract,
    state: 'delivered',
    events: [
      { kind: 'deliver', actor_user_id: recipient, body: 'obsolete' },
      { kind: 'deliver', actor_user_id: recipient, body },
      { kind: 'question', actor_user_id: sender, body: 'ignore' },
    ],
  }
  rpc.mockResolvedValue({ data: reported })
  query.maybeSingle.mockResolvedValue({ data: row })
  reader.mockResolvedValue({ status: 'funded', jobId: '7' })
  expect((await get()).actions).toEqual([])
  auth.mockResolvedValueOnce({ user: { id: recipient }, authMode: 'bearer' })
  expect(await get()).toMatchObject({
    actions: ['deliver'],
    input: { account: assignee, digest, jobId: '7' },
  })
  expect(reader).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ tx, amount: 2000000n, digest })
  )
  reader.mockResolvedValue({ status: 'delivered', jobId: '7' })
  expect((await get()).actions).toEqual(['receipt', 'dispute'])
  rpc.mockResolvedValue({ data: { ...reported, state: 'accepted_delivery' } })
  expect((await get()).actions).toContain('release')
  reader.mockResolvedValue({ status: 'delivered', received: true, due: true, jobId: '7' })
  expect((await get()).actions).toEqual(['autoRelease'])
  for (const status of ['paid', 'refunded', 'pending', 'mismatch']) {
    reader.mockResolvedValueOnce({ status })
    expect((await get()).actions).toEqual([])
  }
  reader.mockRejectedValueOnce(Error('WRONG_CHAIN'))
  expect(await get()).toEqual({ status: 'mismatch', actions: [] })
  reader.mockRejectedValueOnce(Error('private.invalid/secret'))
  const res = await GET(req(), ctx)
  expect(res.status).toBe(503)
  expect(await res.text()).not.toContain('secret')
})
