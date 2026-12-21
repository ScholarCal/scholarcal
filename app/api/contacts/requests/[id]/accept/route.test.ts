import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockRpc = vi.fn()
const mockGetUserById = vi.fn()
const mockProvisionPair = vi.fn()
const mockEnqueueNotification = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, from: mockFrom, rpc: mockRpc }),
}))
vi.mock('@/lib/claw/serverDb', () => ({
  getClawServiceDb: () => ({ auth: { admin: { getUserById: mockGetUserById } } }),
}))
vi.mock('@/lib/contacts/connections', () => ({
  provisionInternalContactPair: (...args: unknown[]) => mockProvisionPair(...args),
}))
vi.mock('@/lib/notifications/contactNotifications', () => ({
  enqueueContactNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}))

import { POST } from './route'

function pendingRequestQuery(row: unknown) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(() => Promise.resolve({ data: row, error: null })),
  }
  return chain
}

describe('POST /api/contacts/requests/:id/accept', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'recipient', email: 'grace@example.com', user_metadata: { full_name: 'Grace' } } },
      error: null,
    })
    mockEnqueueNotification.mockResolvedValue(undefined)
  })

  it('does not accept a request the current user does not own', async () => {
    mockFrom.mockReturnValue(pendingRequestQuery(null))
    const response = await POST(new Request('http://localhost', { method: 'POST' }), {
      params: Promise.resolve({ id: 'request-1' }),
    })
    expect(response.status).toBe(404)
    expect(mockGetUserById).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('provisions both platform agents before atomically accepting and pairing', async () => {
    mockFrom.mockReturnValue(pendingRequestQuery({ id: 'request-1', requester_user_id: 'requester' }))
    mockGetUserById.mockResolvedValue({
      data: { user: { id: 'requester', email: 'ada@example.com' } },
      error: null,
    })
    mockProvisionPair.mockResolvedValue({
      requesterAgent: { did: 'did:requester', name: "Ada's Agent" },
      recipientAgent: { did: 'did:recipient', name: "Grace's Agent" },
      proxyOrigin: 'https://scholarcal.com',
    })
    mockRpc.mockResolvedValue({ data: [{ connection_id: 'connection-1', paired: true }], error: null })

    const response = await POST(new Request('http://localhost', { method: 'POST' }), {
      params: Promise.resolve({ id: 'request-1' }),
    })
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('accept_contact_connection_request', {
      p_request_id: 'request-1',
      p_recipient_agent_did: 'did:recipient',
      p_requester_agent_did: 'did:requester',
      p_recipient_agent_name: "Grace's Agent",
      p_requester_agent_name: "Ada's Agent",
      p_proxy_origin: 'https://scholarcal.com',
    })
    expect(await response.json()).toEqual({
      accepted: true,
      connection: { id: 'connection-1', agent_pairing: 'active' },
    })
    expect(mockEnqueueNotification).toHaveBeenCalledWith({
      type: 'contact_request_accepted',
      target: { userId: 'requester', entityId: 'connection-1' },
      peerName: 'Grace',
    })
  })
})
