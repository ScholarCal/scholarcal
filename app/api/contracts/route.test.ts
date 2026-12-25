import { beforeEach, expect, it, vi } from 'vitest'
import { generateClawKeypair, verifyBytes } from '@/lib/claw/keys'
import { signDraft } from '@/companion/contract-terms'
import { signingBytes } from '@/lib/contracts/terms'
import { POST, GET } from './route'
import { GET as detail } from './[id]/route'
import { GET as options, POST as setSchedule } from './[id]/schedule/route'
import { POST as answer } from './[id]/answer/route'
import { POST as grant } from './delegate-scope/route'
import { GET as record } from './[id]/record/route'
import { GET as list, POST as send } from '../public/v1/contracts/route'
import { GET as get } from '../public/v1/contracts/[id]/route'
import { POST as report } from '../public/v1/contracts/[id]/report/route'

const { rpc, session, key, device, authenticate, machines } = vi.hoisted(() => ({
  rpc: vi.fn(),
  session: vi.fn(),
  key: vi.fn(),
  device: vi.fn(),
  authenticate: vi.fn(),
  machines: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: session }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: key,
  requireScope: (a: string[], s: string) => a.includes(s),
}))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({
  createDeviceRegistry: () => ({ deviceForKey: device, authenticate, list: machines }),
}))

const a = '11111111-1111-4111-8111-111111111111'
const b = '22222222-2222-4222-8222-222222222222'
const id = '33333333-3333-4333-8333-333333333333'
const ctx = { params: Promise.resolve({ id }) }
const pair = generateClawKeypair()
const offer = {
  contract_request_id: a,
  recipient_user_id: b,
  terms: {
    task: 'Review code',
    deliverable: 'PR notes',
    return_method: 'report_text',
  },
}
const snapshot = {
  id,
  sender_user_id: a,
  recipient_user_id: b,
  current_version: 1,
  revision: 1,
  state: 'offered',
  expires_at: '2099-01-01T00:00:00Z',
  contract_request_id: a,
  events: [],
  signatures: [],
  versions: [{ author_user_id: a, terms: offer.terms, terms_hash: 'a'.repeat(64) }],
}
const request = (body?: unknown, query = '') =>
  new Request(
    'https://example.invalid/api/contracts' + query,
    body ? { method: 'POST', body: JSON.stringify(body) } : {}
  )
beforeEach(() => {
  vi.clearAllMocks()
  session.mockResolvedValue({ user: { id: a }, authMode: 'cookie' })
  key.mockResolvedValue({ userId: a, keyId: b, scopes: ['agent:read', 'agent:write'] })
  device.mockResolvedValue({ id, public_key: pair.publicKey })
  authenticate.mockResolvedValue({ ok: true, value: { id, user_id: a, mcp_api_key_id: b } })
  machines.mockResolvedValue([])
  rpc.mockImplementation(async (name, args) => {
    if (name === 'contract_read')
      return { data: args.p_request ? null : args.p_id ? snapshot : { contracts: [] } }
    if (name === 'contract_signing_key')
      return {
        data: { key_id: id, public_key: pair.publicKey, private_key: pair.privateKey, platform: 'server' },
      }
    return { data: { id } }
  })
})

it('TCT-001/005/020 derives the owner, signs on the server and never checks a plan', async () => {
  expect((await POST(request({ ...offer, sender_user_id: b }))).status).toBe(400)
  expect((await POST(request(offer))).status).toBe(200)
  const { p_user, p_cmd } = rpc.mock.calls.at(-1)![1]
  expect(p_user).toBe(a)
  expect(p_cmd.kind).toBe('offer')
  expect(verifyBytes(signingBytes(a, a, b, 1, p_cmd.terms_hash), p_cmd.proof.signature, pair.publicKey)).toBe(
    true
  )
  expect(JSON.stringify(p_cmd)).not.toContain(pair.privateKey)
  expect((await (await record(request(), ctx)).json()).versions[0].canonical_terms).toContain('Review code')
})
it('TCT-001/011 rejects unverified machines, detects tampering and only creates a draft', async () => {
  const input = signDraft(offer, pair, a)
  device.mockResolvedValueOnce(null)
  expect((await send(request(input))).status).toBe(403)
  expect((await send(request({ ...input, terms: { ...input.terms, reward_credits: 5 } }))).status).toBe(403)
  expect((await send(request(input))).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith(
    'contract_write',
    expect.objectContaining({ p_user: a, p_cmd: expect.objectContaining({ kind: 'draft', device_id: id }) })
  )
})
it('TCT-002/004 rejects API-key answers and only lets a session grant its own scope', async () => {
  const body = { contract_request_id: b, action: 'accept', revision: 1 }
  session.mockResolvedValueOnce({ authMode: 'api_key', user: { id: b } })
  expect((await answer(request(body), ctx)).status).toBe(401)
  expect((await answer(request(body), ctx)).status).toBe(403)
  session.mockResolvedValue({ user: { id: b }, authMode: 'bearer' })
  expect((await detail(request(), ctx)).status).toBe(200)
  expect((await answer(request(body), ctx)).status).toBe(200)
  expect((await grant(request({ contract_request_id: a, pair_id: id, granted: true }))).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('contract_scope', {
    p_user: b,
    p_pair: id,
    p_granted: true,
    p_request: a,
  })
})
it('TCT-011/015 scopes list and get, requires a revision for claims and rejects missing scopes', async () => {
  expect((await GET(request())).status).toBe(200)
  expect((await (await list(request(undefined, '?role=sent&state=offered'))).json()).data).toContain(
    '<contract_data>'
  )
  expect(rpc).toHaveBeenLastCalledWith('contract_read', { p_user: a, p_role: 'sent', p_state: 'offered' })
  expect((await get(request(), ctx)).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('contract_read', { p_user: a, p_id: id })
  expect((await get(request(undefined, '?claim=true'), ctx)).status).toBe(400)
  key.mockResolvedValue({ userId: a, scopes: [] })
  expect((await list(request())).status).toBe(403)
  expect((await send(request(offer))).status).toBe(403)
})
it('TCT-011 restricts reports to the recipient key and propagates RPC conflicts', async () => {
  const body = { kind: 'progress', body: 'Working', contract_request_id: b, revision: 1 }
  expect((await report(request(body), ctx)).status).toBe(403)
  key.mockResolvedValue({ userId: b, keyId: b, scopes: ['agent:write'] })
  authenticate.mockResolvedValue({ ok: true, value: { id, user_id: b, mcp_api_key_id: b } })
  device.mockResolvedValueOnce(null)
  expect((await report(request(body), ctx)).status).toBe(403)
  rpc
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { ...snapshot, state: 'accepted' } })
    .mockResolvedValueOnce({ error: { message: 'STALE_CONTRACT' } })
  expect((await report(request(body), ctx)).status).toBe(409)
  expect(rpc).toHaveBeenLastCalledWith('contract_write', expect.objectContaining({ p_user: b }))
})
it('TCT-016/018 refuses academic misconduct and never duplicates a retried send', async () => {
  const bad = signDraft({ ...offer, terms: { ...offer.terms, task: 'Take my test' } }, pair, a)
  expect((await (await send(request(bad))).json()).code).toBe('ACADEMIC_INTEGRITY')
  rpc.mockResolvedValueOnce({
    data: { ...snapshot, events: [{ request_id: a, actor_user_id: a, kind: 'offer' }] },
  })
  expect((await (await POST(request(offer))).json()).replayed).toBe(true)
  expect(rpc.mock.calls.some(([name]) => name === 'contract_write')).toBe(false)
})

it('TCT-012 only a verified recipient with write scope can claim an accepted revision', async () => {
  const req = () => request(undefined, '?claim=true&revision=1&contract_request_id=' + a)
  expect((await get(req(), ctx)).status).toBe(403)
  key.mockResolvedValue({ userId: b, keyId: b, scopes: ['agent:read'] })
  expect((await get(req(), ctx)).status).toBe(403)
  key.mockResolvedValue({ userId: b, keyId: b, scopes: ['agent:write'] })
  expect((await get(req(), ctx)).status).toBe(403) // wrong proof owner
  authenticate.mockResolvedValue({ ok: true, value: { id, user_id: b, mcp_api_key_id: b } })
  expect((await get(req(), ctx)).status).toBe(409) // offered
  rpc
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { ...snapshot, state: 'accepted' } })
  expect((await get(req(), ctx)).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('contract_write', {
    p_user: b,
    p_cmd: expect.objectContaining({
      kind: 'claim',
      state: 'in_progress',
      device_id: id,
      revision: 1,
      key_id: b,
    }),
  })
})
it('TCT-012 only a sender question leaves accepted work unchanged', async () => {
  for (const kind of ['progress', 'deliver', 'question']) {
    rpc
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { ...snapshot, state: 'accepted' } })
    const result = await report(request({ kind, body: 'Where?', revision: 1, contract_request_id: a }), ctx)
    expect(result.status).toBe(kind === 'question' ? 200 : 403)
  }
  expect(rpc).toHaveBeenLastCalledWith(
    'contract_write',
    expect.objectContaining({ p_cmd: expect.objectContaining({ kind: 'question', state: 'accepted' }) })
  )
})
it('TCT-014 exposes a readiness flag to the owner without sharing a machine list', async () => {
  expect(await (await detail(request(), ctx)).json()).toMatchObject({ recipient_has_machine: false })
  machines.mockResolvedValue([{ name: 'Private workstation' }])
  const data = await (await detail(request(), ctx)).json()
  expect(data.recipient_has_machine).toBe(true)
  expect(JSON.stringify(data)).not.toContain('Private workstation')
  expect(machines).toHaveBeenCalledWith(b, expect.any(Date))
})
it('TCT-014 rejects missing, revoked or replayed proofs even for machine reads', async () => {
  authenticate.mockResolvedValue({ ok: false, error: 'NONCE_REUSED' })
  expect((await list(request())).status).toBe(403)
  expect((await get(request(), ctx)).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})

it('TCT-021 retries a website offer with one write and explains recipient consent', async () => {
  const { websiteOffer, offerError } = await import('@/lib/contracts/websiteOffer')
  const input = websiteOffer(b, '  Build a studio site\n', '')
  expect(input.terms).toEqual({
    task: '  Build a studio site\n',
    deliverable: 'Website (SCHOLARCAL-SITE-V1)',
    return_method: 'report_text',
    reward_credits: null,
    limits: { no_spending: true, no_sending_mail: true, no_deleting: true, ask_before_out_of_scope: true },
  })
  expect(websiteOffer(b, 'Site', '12').terms.reward_credits).toBe(12)
  expect((await POST(request(input))).ok).toBe(true)
  rpc.mockResolvedValueOnce({
    data: {
      ...snapshot,
      events: [{ actor_user_id: a, kind: 'offer', request_id: input.contract_request_id }],
    },
  })
  const retry = websiteOffer(b, input.terms.task, '', input)
  expect(retry).toEqual(input)
  expect(websiteOffer(b, 'New brief', '', input).contract_request_id).not.toBe(input.contract_request_id)
  expect(await (await POST(request(retry))).json()).toMatchObject({ replayed: true })
  expect(rpc.mock.calls.filter(([name]) => name === 'contract_write')).toHaveLength(1)
  expect(offerError('CONSENT_REQUIRED')).toContain('This contact hasn’t allowed task offers from you')
})

it('TCT-028 schedules in the same transaction as the signed acceptance and leaves the hash unchanged', async () => {
  session.mockResolvedValue({ authMode: 'bearer', user: { id: b } })
  const schedule = { calendar_id: id, starts_at: '2098-01-01T00:00:00Z', duration_minutes: 45 }
  const input = { contract_request_id: b, revision: 1, action: 'accept', schedule }
  expect((await answer(request(input), ctx)).status).toBe(200)
  expect(rpc.mock.calls.some(([name]) => name === 'contract_write')).toBe(false)
  const [name, args] = rpc.mock.calls.at(-1)!
  expect(name).toBe('contract_schedule')
  expect(args).toMatchObject({ p_user: b, p_schedule: schedule, p_cmd: { kind: 'accept', id, request_id: b } })
  expect(verifyBytes(signingBytes(a, a, b, 1, snapshot.versions[0].terms_hash),
    args.p_cmd.proof.signature, pair.publicKey)).toBe(true)
  expect((await answer(request({ ...input, action: 'decline' }), ctx)).status).toBe(400)
  expect((await answer(request({ ...input, schedule: { ...schedule, duration_minutes: -5 } }), ctx)).status).toBe(400)
})

it('TCT-028/029 schedule reads and edits require an owner session and omit the private busy intervals', async () => {
  session.mockResolvedValue({ authMode: 'api_key', user: { id: b } })
  const start = { revision: 2, schedule: null }
  expect((await options(request(), ctx)).status).toBe(401)
  expect((await setSchedule(request(start), ctx)).status).toBe(401)
  expect(rpc).not.toHaveBeenCalled()
  session.mockResolvedValue({ authMode: 'cookie', user: { id: b } })
  rpc.mockResolvedValueOnce({ data: { calendars: [{ id, name: 'Hermes', busy: [] }], current: null, deadline_at: null } })
  const response = await options(request(undefined, '?duration_minutes=45'), ctx)
  expect(await response.json()).toEqual({
    duration_minutes: 45, calendars: [{ id, name: 'Hermes', starts_at: expect.any(String) }],
  })
  expect(rpc).toHaveBeenLastCalledWith('contract_schedule_options', { p_id: id, p_user: b })
  expect((await setSchedule(request({ ...start, user_id: a }), ctx)).status).toBe(400)
  expect((await setSchedule(request(start), ctx)).status).toBe(200)
  expect(rpc).toHaveBeenLastCalledWith('contract_schedule', {
    p_user: b, p_cmd: { kind: 'schedule', id, revision: 2 }, p_schedule: null,
  })
  rpc.mockResolvedValueOnce({ error: { message: 'RECIPIENT_ONLY' } })
  expect((await setSchedule(request(start), ctx)).status).toBe(403)
})

it('TCT-029/030 holds future, unscheduled and missed contracts even for an authenticated device', async () => {
  key.mockResolvedValue({ userId: b, keyId: b, scopes: ['agent:write'] })
  authenticate.mockResolvedValue({ ok: true, value: { id, user_id: b, mcp_api_key_id: b } })
  for (const flags of [
    { scheduled_for: '2099-01-01T00:00:00Z' },
    { scheduled_for: null, dispatch_held: true },
    { scheduled_for: '2000-01-01T00:00:00Z', deadline_at: '2000-01-01T00:01:00Z' },
  ]) {
    rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { ...snapshot, state: 'accepted', ...flags } })
    const response = await get(request(undefined, '?claim=true&revision=1&contract_request_id=' + a), ctx)
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('CONTRACT_NOT_DUE')
  }
  expect(rpc.mock.calls.some(([name]) => name === 'contract_write')).toBe(false)
})
