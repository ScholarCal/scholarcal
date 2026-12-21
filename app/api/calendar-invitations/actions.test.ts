import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, rpc: mockRpc }),
}))

import { POST as accept } from './[id]/accept/route'
import { POST as decline } from './[id]/decline/route'
import { POST as cancel } from './[id]/cancel/route'

const request = new Request('http://localhost', { method: 'POST' })
const context = { params: Promise.resolve({ id: 'invitation-1' }) }

describe('calendar invitation response routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'recipient-user' } }, error: null })
  })

  it('returns the acknowledged recipient event copy for a free fixed invitation', async () => {
    mockRpc.mockResolvedValue({
      data: [{
        invitation_status: 'accepted',
        participant_id: 'participant-1',
        recipient_event_id: 'recipient-event-1',
        negotiation_job_id: null,
        requires_negotiation: false,
      }],
      error: null,
    })
    const response = await accept(request, context)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      acknowledged: true,
      finalized: true,
      status: 'accepted',
      participant_id: 'participant-1',
      recipient_event_id: 'recipient-event-1',
      negotiation: null,
    })
  })

  it('returns 202 and a pending hook instead of claiming flexible negotiation completed', async () => {
    mockRpc.mockResolvedValue({
      data: [{
        invitation_status: 'negotiation_pending',
        participant_id: 'participant-1',
        recipient_event_id: null,
        negotiation_job_id: 'job-1',
        negotiation_job_status: 'pending',
        requires_negotiation: true,
      }],
      error: null,
    })
    const response = await accept(request, context)
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({
      acknowledged: true,
      finalized: false,
      status: 'negotiation_pending',
      participant_id: 'participant-1',
      recipient_event_id: null,
      negotiation: { job_id: 'job-1', status: 'pending' },
    })
  })

  it('does not accept a sender event that was already cancelled', async () => {
    mockRpc.mockResolvedValue({
      data: [{ invitation_status: 'cancelled', requires_negotiation: false }],
      error: null,
    })
    const response = await accept(request, context)
    expect(response.status).toBe(409)
    expect((await response.json()).finalized).toBe(false)
  })

  it('declines only through the recipient-checked transition', async () => {
    mockRpc.mockResolvedValue({ data: true, error: null })
    const response = await decline(request, context)
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('decline_calendar_event_invitation', {
      p_invitation_id: 'invitation-1',
    })
  })

  it('cancels only through the sender-checked transition and reports copy propagation', async () => {
    mockRpc.mockResolvedValue({ data: true, error: null })
    const response = await cancel(request, context)
    expect(response.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('cancel_calendar_event_invitation', {
      p_invitation_id: 'invitation-1',
    })
    expect(await response.json()).toEqual({ cancelled: true, recipient_copy: 'cancelled_if_present' })
  })

  it('requires authentication before revealing invitation state', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const response = await decline(request, context)
    expect(response.status).toBe(401)
    expect(mockRpc).not.toHaveBeenCalled()
  })
})
