import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserById = vi.hoisted(() => vi.fn())
const adminRpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ auth: { admin: { getUserById } }, rpc: adminRpc }),
}))

import { getOrCreateAgentProfile, resolveAgentByEmail, resolveAgentByContact, AgentIdentityService } from './identity'

// ── Supabase mock factory ────────────────────────────────────────────────────

function createMockSupabase(overrides?: {
  selectResult?: Record<string, unknown> | null
  insertResult?: { data: Record<string, unknown> | null; error: { message: string } | null }
  rpcResult?: unknown
  contactsResult?: Record<string, unknown>[] | null
}) {
  const mockSingle = vi.fn()
  const mockLimit = vi.fn()
  const mockIlike = vi.fn()
  const mockRpc = vi.fn()

  const supabase: any = {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: mockSingle,
          ilike: vi.fn().mockReturnValue({
            limit: mockLimit,
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(),
        }),
      }),
    }),
    rpc: mockRpc,
  }

  return { supabase, mockSingle, mockLimit, mockRpc, mockIlike }
}

beforeEach(() => {
  vi.clearAllMocks()
  adminRpc.mockResolvedValue({ data: null, error: null })
})

// ── getOrCreateAgentProfile ──────────────────────────────────────────────────

describe('getOrCreateAgentProfile', () => {
  it('TC-ID-01: returns existing profile when found', async () => {
    const existing = {
      id: 'agent-1',
      user_id: 'user-1',
      display_name: 'My Agent',
      preferences: { theme: 'dark' },
      auto_accept_threshold: 0.9,
    }

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: existing, error: null }),
          }),
        }),
      }),
    }

    const result = await getOrCreateAgentProfile(supabase, 'user-1')

    expect(result).toEqual({
      id: 'agent-1',
      userId: 'user-1',
      displayName: 'My Agent',
      preferences: { theme: 'dark' },
      autoAcceptThreshold: 0.9,
    })
  })

  it('TC-ID-02: creates new profile when none exists', async () => {
    const created = {
      id: 'agent-new',
      user_id: 'user-2',
      display_name: 'AI Secretary',
      preferences: {},
      auto_accept_threshold: 0.8,
    }

    const insertSingle = vi.fn().mockResolvedValue({ data: created, error: null })
    const selectSingle = vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } })

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: selectSingle,
          }),
        }),
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: insertSingle,
          }),
        }),
      }),
    }

    const result = await getOrCreateAgentProfile(supabase, 'user-2')

    expect(result.id).toBe('agent-new')
    expect(result.displayName).toBe('AI Secretary')
    expect(result.autoAcceptThreshold).toBe(0.8)
  })

  it('TC-ID-02b: defaults a new profile display name to the user\'s real name, not a generic persona', async () => {
    getUserById.mockResolvedValueOnce({ data: { user: { email: 'ethan@example.com', user_metadata: { full_name: 'Ethan Risden' } } } })
    const insertSingle = vi.fn().mockImplementation(async () => ({
      data: { id: 'agent-new', user_id: 'user-2', display_name: 'Ethan Risden', preferences: {}, auto_accept_threshold: 0.8 },
      error: null,
    }))
    const insertMock = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) })
    const selectSingle = vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } })

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: selectSingle }) }),
        insert: insertMock,
      }),
    }

    const result = await getOrCreateAgentProfile(supabase, 'user-2')

    expect(result.displayName).toBe('Ethan Risden')
    expect(insertMock).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'Ethan Risden' }))
  })

  it('TC-ID-02c: falls back to the email local-part when no full name is set', async () => {
    getUserById.mockResolvedValueOnce({ data: { user: { email: 'ethanrisden97@example.com', user_metadata: {} } } })
    const insertMock = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: 'agent-new', user_id: 'user-2', display_name: 'ethanrisden97', preferences: {}, auto_accept_threshold: 0.8 }, error: null }),
      }),
    })
    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }) }) }),
        insert: insertMock,
      }),
    }

    await getOrCreateAgentProfile(supabase, 'user-2')

    expect(insertMock).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'ethanrisden97' }))
  })

  it('TC-ID-02d: self-heals an existing placeholder "AI Secretary" profile to the user\'s real name', async () => {
    getUserById.mockResolvedValueOnce({ data: { user: { email: 'ethan@example.com', user_metadata: { full_name: 'Ethan Risden' } } } })
    const updateEq = vi.fn().mockResolvedValue({ error: null })
    const existing = { id: 'agent-1', user_id: 'user-1', display_name: 'AI Secretary', preferences: {}, auto_accept_threshold: 0.8 }

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: existing, error: null }) }) }),
        update: vi.fn().mockReturnValue({ eq: updateEq }),
      }),
    }

    const result = await getOrCreateAgentProfile(supabase, 'user-1')

    expect(result.displayName).toBe('Ethan Risden')
    expect(updateEq).toHaveBeenCalledWith('id', 'agent-1')
  })

  it('TC-ID-03: throws on insert error', async () => {
    const selectSingle = vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } })
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { message: 'DB constraint failed' } })

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: selectSingle,
          }),
        }),
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: insertSingle,
          }),
        }),
      }),
    }

    await expect(getOrCreateAgentProfile(supabase, 'user-3')).rejects.toThrow(
      'Failed to create agent profile: DB constraint failed'
    )
  })
})

// ── resolveAgentByEmail ──────────────────────────────────────────────────────

describe('resolveAgentByEmail', () => {
  it('TC-ID-04: returns profile for known email', async () => {
    adminRpc.mockResolvedValue({ data: 'user-42', error: null })
    const profile = {
      id: 'agent-42',
      user_id: 'user-42',
      display_name: 'Bob Agent',
      preferences: {},
      auto_accept_threshold: 0.7,
    }

    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: profile, error: null }),
          }),
        }),
      }),
    }

    const result = await resolveAgentByEmail(supabase, 'bob@example.com')

    expect(result).not.toBeNull()
    expect(result!.id).toBe('agent-42')
    expect(result!.displayName).toBe('Bob Agent')
    expect(adminRpc).toHaveBeenCalledWith('get_supabase_user_id_by_email', { p_email: 'bob@example.com' })
  })

  it('TC-ID-05: returns null for unknown email', async () => {
    adminRpc.mockResolvedValue({ data: 'user-99', error: null })
    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    }

    const result = await resolveAgentByEmail(supabase, 'nobody@example.com')
    expect(result).toBeNull()
  })

  it('TC-ID-06: returns null when RPC returns no userId', async () => {
    const supabase: any = {}

    const result = await resolveAgentByEmail(supabase, 'ghost@example.com')
    expect(result).toBeNull()
  })
})

// ── resolveAgentByContact ────────────────────────────────────────────────────

describe('resolveAgentByContact', () => {
  it('TC-ID-07: contact found + on platform -> returns agent and email', async () => {
    adminRpc.mockResolvedValue({ data: 'user-77', error: null })
    const agentProfile = {
      id: 'agent-77',
      user_id: 'user-77',
      display_name: 'Jane Agent',
      preferences: {},
      auto_accept_threshold: 0.85,
    }

    // Build a supabase mock that handles both the contacts query and the agent resolution
    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                ilike: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: [{ email: 'jane@example.com', name: 'Jane Doe' }],
                  }),
                }),
              }),
            }),
          }
        }
        // agent_profiles table
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: agentProfile, error: null }),
            }),
          }),
        }
      }),
    }

    const result = await resolveAgentByContact(supabase, 'user-1', 'Jane')

    expect(result.onPlatform).toBe(true)
    expect(result.email).toBe('jane@example.com')
    expect(result.agent).not.toBeNull()
    expect(result.agent!.id).toBe('agent-77')
  })

  it('TC-ID-08: contact found + off platform -> null agent, email returned', async () => {
    adminRpc.mockResolvedValue({ data: null, error: null })
    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                ilike: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: [{ email: 'external@corp.com', name: 'External Bob' }],
                  }),
                }),
              }),
            }),
          }
        }
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }
      }),
    }

    const result = await resolveAgentByContact(supabase, 'user-1', 'External')

    expect(result.onPlatform).toBe(false)
    expect(result.email).toBe('external@corp.com')
    expect(result.agent).toBeNull()
  })

  it('TC-ID-09: no contact match -> null agent and null email', async () => {
    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            ilike: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [],
              }),
            }),
          }),
        }),
      }),
    }

    const result = await resolveAgentByContact(supabase, 'user-1', 'Nobody')

    expect(result).toEqual({ agent: null, email: null, onPlatform: false })
  })
})

// ── AgentIdentityService ─────────────────────────────────────────────────────

describe('AgentIdentityService', () => {
  it('TC-ID-10: getOrCreateProfile/resolveByEmail/resolveByContact delegate to the underlying functions', async () => {
    adminRpc.mockResolvedValue({ data: 'user-42', error: null })
    const profile = {
      id: 'agent-42',
      user_id: 'user-42',
      display_name: 'Bob Agent',
      preferences: {},
      auto_accept_threshold: 0.7,
    }
    const supabase: any = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: profile, error: null }),
            ilike: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [{ email: 'bob@example.com', name: 'Bob' }] }),
            }),
          }),
        }),
      }),
    }
    const service = new AgentIdentityService(supabase)

    const existing = await service.getOrCreateProfile('user-42')
    expect(existing.id).toBe('agent-42')

    const byEmail = await service.resolveByEmail('bob@example.com')
    expect(byEmail?.id).toBe('agent-42')
    expect(adminRpc).toHaveBeenCalledWith('get_supabase_user_id_by_email', { p_email: 'bob@example.com' })

    const byContact = await service.resolveByContact('user-1', 'Bob')
    expect(byContact.email).toBe('bob@example.com')
    expect(byContact.onPlatform).toBe(true)
  })
})
