import { expect, it, vi } from 'vitest'
import { hashApiKey } from '@/lib/auth/apiKey'
import { createClient } from '@/lib/supabase/server'
import { GET, POST } from './route'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

it('API-016 persists only a digest and prefix, reveals once without caching and lists metadata', async () => {
  const metadata = { id: 'id', label: 'Local agent', scopes: ['agent:read'], expires_at: null }
  const insert = vi.fn().mockReturnThis()
  const select = vi.fn().mockReturnThis()
  const table = {
    insert, select,
    single: async () => ({ data: metadata }),
    eq: vi.fn().mockReturnThis(),
    order: async () => ({ data: [metadata] }),
  }
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from: () => table,
  } as unknown as Awaited<ReturnType<typeof createClient>>)

  const response = await POST(new Request('https://example.test/api/keys', {
    method: 'POST', body: JSON.stringify(metadata),
  }))
  const { key } = await response.json()
  expect(response.status).toBe(201)
  expect(key).toMatch(/^sc-[a-f0-9]{48}$/)
  expect(insert.mock.calls).toEqual([[{
    user_id: 'owner', key_hash: hashApiKey(key), key_prefix: key.slice(0, 12) + '...',
    label: metadata.label, scopes: metadata.scopes, expires_at: null,
  }]])
  expect(await (await GET()).json()).toEqual({ keys: [metadata] })
  expect(select).toHaveBeenLastCalledWith('id, key_prefix, label, scopes, last_used_at, expires_at, revoked_at, created_at')
  expect(response.headers.get('cache-control')).toContain('no-store')
})
