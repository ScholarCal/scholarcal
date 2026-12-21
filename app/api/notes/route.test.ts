import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockCreateCanonicalNote = vi.fn()
const mockListCanonicalNotes = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))

vi.mock('@/lib/notes/service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/notes/service')>()
  return {
    ...original,
    createCanonicalNote: (...args: unknown[]) => mockCreateCanonicalNote(...args),
    listCanonicalNotes: (...args: unknown[]) => mockListCanonicalNotes(...args),
  }
})

import { GET, POST } from './route'
import { WeeklyUsageLimitError } from '@/lib/billing/weeklyEntitlements'

const note = {
  id: '10000000-0000-4000-8000-000000000001',
  title: 'Untitled',
  content_json: { type: 'doc', content: [{ type: 'paragraph' }] },
  content_markdown: null,
  plain_text: '',
  excerpt: '',
  course_name: null,
  tags: [],
  is_pinned: false,
  archived_at: null,
  version: 1,
  created_at: '2026-07-15T00:00:00.000Z',
  updated_at: '2026-07-15T00:00:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ supabase: { from: vi.fn() }, user: { id: 'user-1' } })
})

describe('/api/notes', () => {
  it('requires authentication for note reads', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const response = await GET(new Request('https://scholarcal.com/api/notes'))
    expect(response.status).toBe(401)
  })

  it('creates an empty canonical draft and returns the full note', async () => {
    mockCreateCanonicalNote.mockResolvedValue({ note, idempotent: false })
    const request = new Request('https://scholarcal.com/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer native-token' },
      body: JSON.stringify({}),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(body.note).toMatchObject({ id: note.id, content_json: note.content_json, archived: false, version: 1 })
    expect(mockCreateCanonicalNote).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      input: expect.objectContaining({ title: 'Untitled', tags: [] }),
    }))
  })

  it('returns metadata/excerpts without requiring full content in the list', async () => {
    const summary = Object.fromEntries(Object.entries(note).filter(([key]) => !['content_json', 'content_markdown', 'plain_text'].includes(key)))
    mockListCanonicalNotes.mockResolvedValue({ notes: [summary], count: 1, page: 1, limit: 50 })

    const response = await GET(new Request('https://scholarcal.com/api/notes'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.notes[0]).toMatchObject({ id: note.id, excerpt: '', archived: false })
    expect(body.notes[0]).not.toHaveProperty('content_json')
  })

  it('rejects unsafe rich content before calling storage', async () => {
    const response = await POST(new Request('https://scholarcal.com/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_json: { type: 'doc', content: [{ type: 'html', attrs: { html: '<script>alert(1)</script>' } }] },
      }),
    }))

    expect(response.status).toBe(400)
    expect(mockCreateCanonicalNote).not.toHaveBeenCalled()
  })

  it('returns the shared weekly limit response when note creation is exhausted', async () => {
    mockCreateCanonicalNote.mockRejectedValue(new WeeklyUsageLimitError({
      allowed: false,
      reservationId: null,
      feature: 'notes_created',
      tier: 'free',
      limit: 10,
      used: 10,
      requested: 1,
      remaining: 0,
      weekStart: '2026-07-13T00:00:00.000Z',
      resetAt: '2026-07-20T00:00:00.000Z',
      idempotent: false,
    }))

    const response = await POST(new Request('https://scholarcal.com/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))

    expect(response.status).toBe(429)
    await expect(response.json()).resolves.toMatchObject({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'notes_created',
      reset_at: '2026-07-20T00:00:00.000Z',
      upgrade_url: '/pricing?checkout=pro_monthly',
      recommended_plan: 'pro',
    })
  })
})
