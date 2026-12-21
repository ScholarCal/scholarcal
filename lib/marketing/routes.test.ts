import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST as chat } from '@/app/api/chat/public/route'
import { POST as live } from '@/app/api/public/v1/live/route'
import { Threads, type Thread } from './threads'
import { SupportAgent } from './agent'
const fixture = vi.hoisted(() => ({ rpc: vi.fn(), after: vi.fn(), key: vi.fn() }))
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: fixture.after,
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: fixture.rpc }) }))
vi.mock('@/lib/auth/apiKey', () => ({ validateApiKeyFromHeader: fixture.key }))
const id = '6fd20825-b3a1-462e-be07-2904d6355e92'
const thread: Thread = {
  id,
  user_id: null,
  visitor_hash: 'hash',
  messages: [],
  lease: null,
  ticket: null,
  deadline: null,
  state: 'idle',
}
const url = 'https://scholarcal.com'
const ask = (text: string) =>
  chat(
    new NextRequest(url + '/api/chat/public', {
      method: 'POST',
      headers: { origin: url, 'x-site-chat': '1', 'x-real-ip': '127.0.0.1' },
      body: JSON.stringify({ text }),
    }),
  )
beforeEach(() => {
  fixture.key.mockResolvedValue({ userId: 'owner', scopes: ['agent:write', 'agent:read'] })
  vi.stubEnv('SCHOLARCAL_OWNER_USER_ID', 'owner')
  vi.stubEnv('ANTHROPIC_API_KEY', '')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})
it('enforces per-browser and network quotas before creating a thread', async () => {
  const open = vi.spyOn(Threads.prototype, 'open')
  fixture.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false })
  expect((await ask('hello')).status).toBe(429)
  expect(fixture.rpc.mock.calls[0][1].p_actor).toMatch(/^chat:[a-f0-9]{64}$/)
  expect(fixture.rpc.mock.calls[1][1].p_actor).toMatch(/^chat-ip:/)
  expect(open).not.toHaveBeenCalled()
})
it('MKT-003 concurrent callers race for one lease, loser gets conflict', async () => {
  // Model the transaction boundary. SQL lock and stale token predicates are
  // checked separately in transport.test.ts.
  let active = false
  fixture.rpc.mockImplementation(async (name, { p_op }) => {
    if (name === 'support_admit') return { data: true }
    if (p_op !== 'claim' || active) return { data: null }
    active = true
    return { data: { ...thread, lease: id, state: 'claimed' } }
  })
  const claim = () =>
    live(
      new Request(url + '/api/public/v1/live', {
        method: 'POST',
        body: JSON.stringify({ action: 'claim_live_escalation', id }),
      }),
    )
  const result = await Promise.all([claim(), claim()])
  expect(result.map((r) => r.status).sort()).toEqual([200, 409])
  expect(JSON.stringify(await result.find((r) => r.ok)!.json())).not.toContain('visitor_hash')
})
it('escalates an uncertain answer, defers device notification, returns ticket in this browser', async () => {
  fixture.rpc.mockResolvedValue({ data: true })
  const waiting = { ...thread, state: 'waiting', deadline: new Date(Date.now() + 60000).toISOString() }
  vi.spyOn(Threads.prototype, 'open').mockResolvedValue(thread)
  vi.spyOn(Threads.prototype, 'version').mockResolvedValue('v1')
  vi.spyOn(Threads.prototype, 'step')
    .mockResolvedValueOnce({ ...thread, state: 'thinking', lease: id })
    .mockResolvedValueOnce(waiting)
  vi.spyOn(SupportAgent.prototype, 'fast').mockResolvedValue(null)
  const notify = vi.spyOn(Threads.prototype, 'notify').mockResolvedValue()
  const recover = vi.spyOn(Threads.prototype, 'recover').mockResolvedValue()
  const response = await ask('Can you check an issue?')
  expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/i)
  expect(JSON.parse(await response.text()).view.pending).toBe(true)
  expect(notify).not.toHaveBeenCalled()
  await fixture.after.mock.calls[0][0]()
  expect(notify).toHaveBeenCalledWith(id)
  expect(recover).toHaveBeenCalledWith(waiting)
})
it('only proposes a checkout and never calls it from the hosted agent', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test')
  const step = vi.fn(async () => ({
    ...thread,
    user_id: 'self',
    lease: id,
    messages: [{ role: 'visitor', text: 'Upgrade to Plus' }],
  }))
  const store = {
    step,
    tickets: { admit: async () => true },
    db: { from: () => ({ insert: async () => ({}) }) },
  } as unknown as Threads
  const call = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        content: [{ type: 'tool_use', name: 'action', id: 'tool', input: { choice: 'plus' } }],
        usage: {},
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        content: [{ type: 'text', text: 'Review your monthly checkout [M1].' }],
        usage: {},
      }),
    )
  vi.stubGlobal('fetch', call)
  try {
    await new SupportAgent(store, thread, 'test').live()
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls.every((c) => c[0] === 'https://api.anthropic.com/v1/messages')).toBe(true)
    expect(step).toHaveBeenCalledWith(
      id,
      'finish',
      expect.objectContaining({
        entry: expect.objectContaining({ action: expect.objectContaining({ href: 'pro_monthly' }) }),
      }),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})
