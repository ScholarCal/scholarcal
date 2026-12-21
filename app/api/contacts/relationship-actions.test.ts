import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, rpc: mockRpc }),
}))

import { DELETE as cancelRequest } from './requests/[id]/route'
import { POST as declineRequest } from './requests/[id]/decline/route'
import { POST as revokeConnection } from './connections/[id]/revoke/route'

const context = { params: Promise.resolve({ id: 'relationship-1' }) }

describe('contact relationship mutation routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockRpc.mockResolvedValue({ data: true, error: null })
  })

  it('cancels a pending outgoing request through the participant-checked RPC', async () => {
    const response = await cancelRequest(new Request('http://localhost', { method: 'DELETE' }), context)
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('cancel_contact_connection_request', {
      p_request_id: 'relationship-1',
    })
  })

  it('declines a pending incoming request through the participant-checked RPC', async () => {
    const response = await declineRequest(new Request('http://localhost', { method: 'POST' }), context)
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('decline_contact_connection_request', {
      p_request_id: 'relationship-1',
    })
  })

  it('revokes both the connection and its internal agent authorization', async () => {
    const response = await revokeConnection(new Request('http://localhost', { method: 'POST' }), context)
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('revoke_contact_connection', {
      p_connection_id: 'relationship-1',
    })
    expect(await response.json()).toEqual({ revoked: true, agent_pairing: 'revoked' })
  })

  it('does not reveal whether a relationship exists to an unauthenticated caller', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const response = await revokeConnection(new Request('http://localhost', { method: 'POST' }), context)
    expect(response.status).toBe(401)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('returns not found when the RPC participant check refuses the mutation', async () => {
    mockRpc.mockResolvedValue({ data: false, error: null })
    const response = await declineRequest(new Request('http://localhost', { method: 'POST' }), context)
    expect(response.status).toBe(404)
  })
})
