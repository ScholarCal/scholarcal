import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticate = vi.fn()
const mockResolvePair = vi.fn()
const mockReceive = vi.fn()
const mockGetTask = vi.fn()
const mockDb = { from: vi.fn() }

vi.mock('@/lib/claw/registryKeys', () => ({ getRegistryConfig: () => ({ kid: 'kid-1', jwk: { x: 'public' } }) }))
vi.mock('@/lib/claw/serverDb', () => ({ getClawServiceDb: () => mockDb }))
vi.mock('@/lib/claw/auth', () => ({
  extractClawHeaders: vi.fn(() => ({})),
  authenticateClawRequest: (...args: unknown[]) => mockAuthenticate(...args),
}))
vi.mock('@/lib/a2a/inbound', async () => {
  const actual = await vi.importActual<typeof import('@/lib/a2a/inbound')>('@/lib/a2a/inbound')
  return {
    ...actual,
    resolvePairedRecipient: (...args: unknown[]) => mockResolvePair(...args),
    receiveInboundSkillRequest: (...args: unknown[]) => mockReceive(...args),
    getInboundTask: (...args: unknown[]) => mockGetTask(...args),
  }
})

import { POST } from './route'

const recipient = { userId: 'user-1', localDid: 'did:local', peerDid: 'did:peer', pairId: 'pair-1', peerProxyOrigin: 'https://peer.example', peerContactEmail: 'peer@example.com' }
const task = { id: 'task-1', contextId: 'ctx-1', kind: 'task', status: { state: 'input-required', timestamp: '2026-07-13T00:00:00Z' } }

function rpc(method: string, params: Record<string, unknown>) {
  return new Request('https://scholarcal.com/api/a2a', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
}

const message = {
  role: 'user', messageId: 'message-1', parts: [{ kind: 'data', data: {
    skill: 'schedule_meeting', title: 'Sync', durationMinutes: 30,
    proposedTimes: [{ start: '2026-07-15T14:00:00.000Z', end: '2026-07-15T14:30:00.000Z' }],
  } }],
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticate.mockResolvedValue({ ok: true, claims: { sub: 'did:peer' } })
  mockResolvePair.mockResolvedValue(recipient)
  mockReceive.mockResolvedValue(task)
  mockGetTask.mockResolvedValue(task)
})

describe('POST /api/a2a', () => {
  it('requires valid Clawdentity AIT+PoP', async () => {
    mockAuthenticate.mockResolvedValue({ ok: false, status: 401, error: 'INVALID_SIGNATURE' })
    const response = await POST(rpc('message/send', { toAgentDid: 'did:local', message }))
    expect(response.status).toBe(401)
    expect((await response.json()).error.code).toBe(-32004)
  })

  it('requires an active pair with the local recipient', async () => {
    mockResolvePair.mockResolvedValue(null)
    const response = await POST(rpc('message/send', { toAgentDid: 'did:local', message }))
    expect(response.status).toBe(403)
    expect(mockReceive).not.toHaveBeenCalled()
  })

  it('accepts an idempotent schedule meeting task', async () => {
    const response = await POST(rpc('message/send', { toAgentDid: 'did:local', message }))
    const body = await response.json()
    expect(body.result).toEqual(task)
    expect(mockReceive).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'message-1', recipient }))
  })

  it.each(['share_availability', 'reschedule', 'cancel', 'delegate_task'])(
    'dispatches a valid %s request through the paired skill handler',
    async (skill) => {
      const payloads: Record<string, Record<string, unknown>> = {
        share_availability: {
          skill,
          candidateTimes: [{ start: '2026-07-15T14:00:00.000Z', end: '2026-07-15T14:30:00.000Z' }],
        },
        reschedule: {
          skill,
          negotiationId: '11111111-1111-4111-8111-111111111111',
          proposedTimes: [{ start: '2026-07-16T14:00:00.000Z', end: '2026-07-16T14:30:00.000Z' }],
        },
        cancel: { skill, negotiationId: '11111111-1111-4111-8111-111111111111' },
        delegate_task: { skill, title: 'Review project outline' },
      }
      const skillMessage = { ...message, parts: [{ kind: 'data', data: payloads[skill] }] }
      const response = await POST(rpc('message/send', { toAgentDid: 'did:local', message: skillMessage }))
      expect((await response.json()).result).toEqual(task)
      expect(mockReceive).toHaveBeenCalledWith(expect.objectContaining({
        request: expect.objectContaining({ skill }),
      }))
    },
  )

  it('returns only tasks scoped through the authenticated pair', async () => {
    const response = await POST(rpc('tasks/get', { toAgentDid: 'did:local', id: 'task-1' }))
    expect((await response.json()).result).toEqual(task)
    expect(mockGetTask).toHaveBeenCalledWith({ db: mockDb, recipient, taskId: 'task-1' })
  })

  it('does not expose database or negotiation details in internal RPC errors', async () => {
    mockReceive.mockRejectedValueOnce(new Error('secret database detail'))
    const response = await POST(rpc('message/send', { toAgentDid: 'did:local', message }))
    expect((await response.json()).error).toMatchObject({
      code: -32603,
      message: 'A2A request failed',
    })
  })

  it('rejects unsupported methods', async () => {
    const response = await POST(rpc('tasks/cancel', { toAgentDid: 'did:local' }))
    expect((await response.json()).error.code).toBe(-32601)
  })
})
