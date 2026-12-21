import { describe, expect, it, vi } from 'vitest'
import { matchesConnectedGoogleAccount } from './account'

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: vi.fn(async () => ({ accessToken: 'current-owner' })),
  ensureFreshToken: vi.fn(async (_db, connection) => connection),
}))

describe('Google account binding', () => {
  it('checks the provider subject from both OAuth tokens', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ sub: 'owner', email: 'before@example.com' }))
      .mockResolvedValueOnce(Response.json({ sub: 'owner', email: 'after@example.com' }))
    await expect(matchesConnectedGoogleAccount({} as never, 'user', 'agent', fetchImpl)).resolves.toBe(true)
    expect(fetchImpl.mock.calls.map(([, init]) => init?.headers)).toEqual([
      { Authorization: 'Bearer current-owner' }, { Authorization: 'Bearer agent' },
    ])
    fetchImpl.mockResolvedValueOnce(Response.json({ sub: 'new-owner' }))
      .mockResolvedValueOnce(Response.json({ sub: 'owner' }))
    await expect(matchesConnectedGoogleAccount({} as never, 'user', 'agent', fetchImpl)).resolves.toBe(false)
  })

  it('requires the owner connection to grant the identity scope', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ sub: 'owner' }))
    await expect(matchesConnectedGoogleAccount({} as never, 'user', 'agent', fetchImpl)).resolves.toBe(false)
  })
})
