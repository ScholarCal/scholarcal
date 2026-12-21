import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = { from: mockFrom }

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockSupabase,
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))

import { GET } from './route'

const VALID_ID = '11111111-1111-1111-1111-111111111111'

function req() {
  return new Request(`http://localhost/api/public/v1/meetings/${VALID_ID}`, {
    headers: { Authorization: 'Bearer scholarcal-api-key' },
  })
}
function params() {
  return { params: Promise.resolve({ meetingId: VALID_ID }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
})

describe('GET /api/public/v1/meetings/[meetingId]', () => {
  it('returns meeting detail with summary, items, and linked note id', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: VALID_ID, title: 'Sync', status: 'completed' }, error: null }) }) }) }),
        }
      }
      if (table === 'meeting_summaries') {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { summary_markdown: '# Notes', decisions: ['ship'], risks: [] }, error: null }) }) }) }) }
      }
      if (table === 'notes') {
        return { select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ order: () => ({ limit: () => ({ maybeSingle: () => Promise.resolve({ data: { id: 'note-9' }, error: null }) }) }) }) }) }) }) }
      }
      // meeting_recommendations, meeting_action_items
      return { select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) }
    })

    const response = await GET(req(), params())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.data.summary_markdown).toBe('# Notes')
    expect(body.data.note_id).toBe('note-9')
    expect(body.data.decisions).toEqual(['ship'])
  })

  it('returns 404 when the meeting is not the key owner\'s', async () => {
    mockFrom.mockImplementation(() => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
    }))
    const response = await GET(req(), params())
    expect(response.status).toBe(404)
  })

  it('rejects an invalid meeting id', async () => {
    const response = await GET(
      new Request('http://localhost/api/public/v1/meetings/not-a-uuid', { headers: { Authorization: 'Bearer k' } }),
      { params: Promise.resolve({ meetingId: 'not-a-uuid' }) },
    )
    expect(response.status).toBe(400)
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(req(), params())
    expect(response.status).toBe(403)
  })
})
