import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockImportLectureNote = vi.fn()
const mockCreateAdminClient = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}))

vi.mock('@/lib/notes/import', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/notes/import')>()
  return {
    ...original,
    importLectureNote: (...args: unknown[]) => mockImportLectureNote(...args),
  }
})

import { POST } from './route'
import { WeeklyUsageLimitError } from '@/lib/billing/weeklyEntitlements'

function request(body: unknown, authorization?: string) {
  return new Request('http://localhost/api/notes/import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockCreateAdminClient.mockReturnValue({ from: vi.fn(), rpc: vi.fn() })
})

describe('POST /api/notes/import', () => {
  it('authenticates the request so extension Bearer tokens are supported', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const req = request({ title: 'Lecture' }, 'Bearer extension-token')

    const response = await POST(req)

    expect(response.status).toBe(401)
    expect(mockAuthenticateRequest).toHaveBeenCalledWith(req)
  })

  it('rejects implicit imports without user confirmation', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })

    const response = await POST(request({
      title: 'Lecture',
      source: { provider: 'bettercampus' },
      notes_markdown: 'Pasted notes',
    }))

    expect(response.status).toBe(400)
    expect(mockImportLectureNote).not.toHaveBeenCalled()
  })

  it('imports user-pasted notes into the authenticated account', async () => {
    const supabase = { from: vi.fn() }
    const admin = { from: vi.fn(), rpc: vi.fn() }
    mockCreateAdminClient.mockReturnValue(admin)
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: 'user-1' } })
    mockImportLectureNote.mockResolvedValue({
      noteId: 'note-1',
      meetingId: 'meeting-1',
      segmentCount: 2,
      deduplicated: false,
    })

    const response = await POST(request({
      title: 'Lecture 4',
      course_name: 'Biology',
      source: { provider: 'bettercampus' },
      notes_markdown: 'Pasted notes',
      transcript_text: '[00:01] Welcome\n[00:12] Mitosis',
      user_confirmed_import: true,
    }, 'Bearer extension-token'))
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(body).toMatchObject({
      code: 'NOTE_IMPORT_OK',
      note_id: 'note-1',
      meeting_id: 'meeting-1',
      transcript_segments: 2,
    })
    expect(mockImportLectureNote).toHaveBeenCalledWith(expect.objectContaining({
      db: admin,
      userId: 'user-1',
    }))
  })

  it('returns the existing note when a repeated import is deduplicated', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    mockImportLectureNote.mockResolvedValue({
      noteId: 'note-1',
      meetingId: 'meeting-1',
      segmentCount: 0,
      deduplicated: true,
    })

    const response = await POST(request({
      title: 'Lecture 4',
      notes_markdown: 'Pasted notes',
      user_confirmed_import: true,
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.code).toBe('NOTE_IMPORT_ALREADY_EXISTS')
  })

  it('uses the shared weekly limit response for a new imported note', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    mockImportLectureNote.mockRejectedValue(new WeeklyUsageLimitError({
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

    const response = await POST(request({
      title: 'Lecture 5',
      notes_markdown: 'Pasted notes',
      user_confirmed_import: true,
    }))

    expect(response.status).toBe(429)
    await expect(response.json()).resolves.toMatchObject({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'notes_created',
    })
  })
})
