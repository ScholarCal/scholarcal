import { expect, it, vi } from 'vitest'
import { POST } from './route'
import { calendarHealthContext } from '@/lib/integrations/calendarHealth'

const { db, sync, fetchFeed } = vi.hoisted(() => ({
  db: {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    single: vi.fn(),
  },
  sync: vi.fn(),
  fetchFeed: vi.fn(),
}))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => ({ supabase: db, user: { id: 'owner' } }),
}))
vi.mock('@/lib/integrations/icalSubscriptions', () => ({
  syncSubscription: sync,
  fetchIcsUrl: fetchFeed,
  parseIcsText: () => [],
}))
const feed = {
  id: 'sub',
  feed_url: 'https://canvas.fau.edu/feeds/calendars/old.ics',
  enabled: true,
  last_synced_at: new Date().toISOString(),
}
const url = 'https://canvas.fau.edu/feeds/calendars/new.ics'
const refresh = (body = {}) =>
  POST(
    new Request('https://example.org', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: { id: 'sub' } }
  )

it('AST-042 keeps a working school link independent of a revoked token', () => {
  const revoked = [{ provider: 'canvas', status: 'revoked', last_sync_at: null }]
  expect(calendarHealthContext(revoked, [feed])).toBe('')
  for (const failure of [{ last_error: 'ICAL_FETCH_FAILED:403' }, { consecutive_failures: 2 }]) {
    const message = calendarHealthContext(revoked, [{ ...feed, ...failure }])
    expect(message).toContain('Update link')
    expect(message).not.toContain('old.ics')
  }
})

it('AST-044 validates before replacing the owned link and immediately syncs the same subscription', async () => {
  db.single.mockResolvedValue({ data: feed })
  fetchFeed.mockRejectedValueOnce(new Error('ICAL_FETCH_FAILED:403'))
  expect((await refresh({ url })).ok).toBe(false)
  expect(db.update).not.toHaveBeenCalled()
  expect(sync).not.toHaveBeenCalled()
  expect((await refresh({ url })).ok).toBe(true)
  expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ feed_url: url }))
  expect(db.eq).toHaveBeenCalledWith('user_id', 'owner')
  expect(sync).toHaveBeenCalledWith(db, 'owner', expect.objectContaining({ id: 'sub', feed_url: url }))
  expect((await refresh()).ok).toBe(true)
  expect(sync).toHaveBeenLastCalledWith(db, 'owner', expect.objectContaining({ feed_url: feed.feed_url }))
})
