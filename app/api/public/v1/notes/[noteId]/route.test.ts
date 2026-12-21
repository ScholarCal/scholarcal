import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockGetCanonicalNote = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: vi.fn() }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
vi.mock('@/lib/notes/service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/notes/service')>('@/lib/notes/service')
  return {
    ...actual,
    getCanonicalNote: (...args: unknown[]) => mockGetCanonicalNote(...args),
  }
})

import { GET } from './route'
import { NotesServiceError } from '@/lib/notes/service'

const VALID_ID = '22222222-2222-2222-2222-222222222222'
const params = () => ({ params: Promise.resolve({ noteId: VALID_ID }) })
const req = () => new Request(`http://localhost/api/public/v1/notes/${VALID_ID}`, {
  headers: { Authorization: 'Bearer scholarcal-api-key' },
})

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
})

describe('GET /api/public/v1/notes/[noteId]', () => {
  it('returns the note body', async () => {
    mockGetCanonicalNote.mockResolvedValue({ id: VALID_ID, title: 'CEN homework', archived_at: null, content_markdown: '# Work' })
    const response = await GET(req(), params())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.note.id).toBe(VALID_ID)
    expect(body.note.archived).toBe(false)
    expect(mockGetCanonicalNote).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', noteId: VALID_ID }),
    )
  })

  it('maps NOTE_NOT_FOUND to 404', async () => {
    mockGetCanonicalNote.mockRejectedValue(new NotesServiceError('NOTE_NOT_FOUND', 'Note not found'))
    const response = await GET(req(), params())
    expect(response.status).toBe(404)
  })

  it('rejects an invalid note id', async () => {
    const response = await GET(
      new Request('http://localhost/api/public/v1/notes/not-a-uuid', { headers: { Authorization: 'Bearer k' } }),
      { params: Promise.resolve({ noteId: 'not-a-uuid' }) },
    )
    expect(response.status).toBe(400)
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(req(), params())
    expect(response.status).toBe(403)
  })
})
