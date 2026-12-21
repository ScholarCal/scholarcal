import { describe, expect, it, vi } from 'vitest'
import {
  provisionInternalContactPair,
  toContactConnectionView,
  toContactRequestView,
  type ContactConnectionRow,
  type ContactRequestRow,
} from './connections'
import { getOrProvisionPlatformAgent } from '@/lib/claw/platformAgent'

vi.mock('@/lib/claw/platformAgent', () => ({
  getOrProvisionPlatformAgent: vi.fn(),
}))

const request: ContactRequestRow = {
  id: 'request-1',
  requester_user_id: 'user-a',
  recipient_user_id: 'user-b',
  requester_name: 'Ada',
  requester_email: 'ada@example.com',
  recipient_name: 'Grace',
  recipient_email: 'grace@example.com',
  status: 'pending',
  created_at: '2026-07-15T12:00:00.000Z',
  responded_at: null,
}

describe('contact connection domain views', () => {
  it('shows the requester on an incoming request without exposing internal user IDs', () => {
    expect(toContactRequestView(request, 'user-b')).toEqual({
      id: 'request-1',
      direction: 'incoming',
      peer: { name: 'Ada', email: 'ada@example.com' },
      status: 'pending',
      created_at: '2026-07-15T12:00:00.000Z',
      responded_at: null,
    })
  })

  it('shows the recipient on an outgoing request', () => {
    expect(toContactRequestView(request, 'user-a')).toMatchObject({
      direction: 'outgoing',
      peer: { name: 'Grace', email: 'grace@example.com' },
    })
  })

  it('derives the connected peer from the accepted source request', () => {
    const connection: ContactConnectionRow = {
      id: 'connection-1',
      user_a_id: 'user-a',
      user_b_id: 'user-b',
      source_request_id: request.id,
      status: 'active',
      created_at: request.created_at,
      updated_at: request.created_at,
      revoked_at: null,
    }
    expect(toContactConnectionView(connection, request, 'user-b')).toMatchObject({
      id: 'connection-1',
      peer: { name: 'Ada', email: 'ada@example.com' },
      agent_pairing: 'active',
    })
  })
})

describe('internal contact agent provisioning', () => {
  it('provisions both ScholarCal-owned agents with the configured registry host', async () => {
    vi.mocked(getOrProvisionPlatformAgent)
      .mockResolvedValueOnce({ id: 'agent-a', did: 'did:a', ownerDid: 'owner:a', name: "Ada's Agent" })
      .mockResolvedValueOnce({ id: 'agent-b', did: 'did:b', ownerDid: 'owner:b', name: "Grace's Agent" })

    const db = {} as never
    const result = await provisionInternalContactPair({
      serviceDb: db,
      requester: {
        id: 'user-a', email: 'ada@example.com', user_metadata: { full_name: 'Ada' },
      } as never,
      recipient: {
        id: 'user-b', email: 'grace@example.com', user_metadata: { full_name: 'Grace' },
      } as never,
      registryHost: 'agents.scholarcal.test',
    })

    expect(getOrProvisionPlatformAgent).toHaveBeenCalledTimes(2)
    expect(getOrProvisionPlatformAgent).toHaveBeenCalledWith(expect.objectContaining({
      db,
      serviceDb: db,
      userId: 'user-a',
      displayName: "Ada's Agent",
      config: { host: 'agents.scholarcal.test' },
    }))
    expect(result).toMatchObject({
      requesterAgent: { did: 'did:a' },
      recipientAgent: { did: 'did:b' },
      proxyOrigin: 'https://agents.scholarcal.test',
    })
  })
})
