import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryApprovalDesk } from '@/lib/approvals/memoryApprovalStores'

const state = vi.hoisted(() => ({ env: null as any, key: null as any, session: null as any, device: null as any }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/auth/apiKey', async (original) => ({ ...(await original<typeof import('@/lib/auth/apiKey')>()), validateApiKeyFromHeader: async () => state.key }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: async () => state.session }))
vi.mock('@/lib/approvals/supabaseApprovalStores', () => ({ createApprovalDesk: () => state.env.desk }))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({ createDeviceRegistry: () => ({ deviceForKey: async () => state.device }) }))

import { GET as pending } from './route'
import { POST as decide } from './[id]/route'
import { GET as agentGet, POST as agentAsk } from '../public/v1/approvals/route'

const ORIGIN = 'https://scholarcal.com'
const mac = { id: '11111111-1111-4111-8111-000000000001', user_id: 'owner-1', name: 'MacBook Air' }
const agent = (init: RequestInit & { url?: string } = {}) => new Request(ORIGIN + '/api/public/v1/approvals' + (init.url ?? ''), { headers: { authorization: 'Bearer sc-x', 'x-scholarcal-conversation': 'codex-9b1e0a' }, ...init })
const answer = (id: string, decision: string) => decide(new Request(`${ORIGIN}/api/approvals/${id}`, { method: 'POST', body: JSON.stringify({ decision, via: 'ios' }) }), { params: Promise.resolve({ id }) })

beforeEach(() => { state.env = memoryApprovalDesk([mac]); state.key = null; state.session = null; state.device = null })

describe('approval routes (DEV-032..037)', () => {
  it('TC-DEV-032-API-01: an agent asks and reads the answer; the owner sees it waiting and answers with their own session', async () => {
    state.key = { userId: 'owner-1', scopes: ['agent:read', 'agent:write'], keyId: 'k1' }
    state.device = mac
    const asked = await agentAsk(agent({ method: 'POST', body: JSON.stringify({ action: 'Deploy ramwarden.com to production', detail: 'vercel deploy --prod' }) }))
    expect(asked.status).toBe(201)
    const { approval, note } = await asked.json()
    expect(approval).toMatchObject({ status: 'pending', requested_by: { name: 'MacBook Air', conversation_label: 'codex-9b1e0a' } })
    expect(note).toMatch(/exactly the action and detail/)
    expect(state.env.asked).toHaveLength(1)

    state.session = { user: { id: 'owner-1' }, authMode: 'bearer' }
    expect((await (await pending(new Request(ORIGIN + '/api/approvals'))).json()).approvals).toHaveLength(1)
    const yes = await answer(approval.id, 'approve')
    expect(yes.status).toBe(200)
    expect((await yes.json()).approval.status).toBe('approved')
    expect((await answer(approval.id, 'decline')).status).toBe(409)

    const read = await (await agentGet(agent({ url: `?id=${approval.id}` }))).json()
    expect(read.approval).toMatchObject({ status: 'approved', action: 'Deploy ramwarden.com to production', detail: 'vercel deploy --prod' })
    expect(read.note).toMatch(/nothing else/)
  })

  it('TC-DEV-034-API-01: nothing an agent holds can answer; scopes and owners are enforced', async () => {
    state.key = { userId: 'owner-1', scopes: ['agent:read', 'agent:write'], keyId: 'k1' }
    const { approval } = await (await agentAsk(agent({ method: 'POST', body: JSON.stringify({ action: 'Deploy' }) }))).json()
    // No session: the answer route refuses, also for a request that carries an API key.
    expect((await answer(approval.id, 'approve')).status).toBe(401)
    state.session = { user: { id: 'owner-1' }, authMode: 'api_key' }
    expect((await answer(approval.id, 'approve')).status).toBe(401)
    state.session = null
    expect((await pending(new Request(ORIGIN + '/api/approvals'))).status).toBe(401)
    expect(state.env.approvals[0].status).toBe('pending')
    // Another signed-in person cannot answer it either.
    state.session = { user: { id: 'owner-2' }, authMode: 'bearer' }
    expect((await answer(approval.id, 'approve')).status).toBe(404)
    state.key = { userId: 'owner-1', scopes: ['agent:read'] }
    expect((await agentAsk(agent({ method: 'POST', body: '{"action":"x"}' }))).status).toBe(403)
    state.key = { userId: 'owner-2', scopes: ['agent:read'] }
    expect((await agentGet(agent({ url: `?id=${approval.id}` }))).status).toBe(404)
    state.key = null
    expect((await agentGet(agent({ url: `?id=${approval.id}` }))).status).toBe(401)
  })
})
