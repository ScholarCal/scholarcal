import { beforeEach, describe, expect, it, vi } from 'vitest'

const maybeSingle = vi.fn()
const upsert = vi.fn()
const updateEq = vi.fn()
const db = {
  from: vi.fn((table: string) => table === 'campaign_email_recipients'
    ? {
        select: () => ({ eq: () => ({ maybeSingle }) }),
        update: () => ({ eq: updateEq }),
      }
    : { upsert }),
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))

import { GET, POST } from './route'

const token = 'a'.repeat(32)

beforeEach(() => {
  vi.clearAllMocks()
  maybeSingle.mockResolvedValue({ data: { id: 'r1', email_normalized: 'user@example.com', campaign_key: 'early_supporter_2026' }, error: null })
  upsert.mockResolvedValue({ error: null })
  updateEq.mockResolvedValue({ error: null })
})

describe('campaign unsubscribe', () => {
  it('shows confirmation on a normal link click without writing', async () => {
    const response = await GET(new Request(`https://scholarcal.com/api/campaigns/unsubscribe?token=${token}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toContain('<form method="post"')
    expect(db.from).not.toHaveBeenCalled()
  })

  it('suppresses globally and marks the campaign recipient on POST', async () => {
    const response = await POST(new Request(`https://scholarcal.com/api/campaigns/unsubscribe?token=${token}`, { method: 'POST' }))
    expect(response.status).toBe(200)
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      email_normalized: 'user@example.com', reason: 'unsubscribed', source_program: 'user_announcements',
    }), expect.anything())
    expect(updateEq).toHaveBeenCalledWith('id', 'r1')
  })
})
