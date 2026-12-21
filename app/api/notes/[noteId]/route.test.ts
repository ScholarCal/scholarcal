import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockGetCanonicalNote = vi.fn()
const mockPatchCanonicalNote = vi.fn()
const mockSoftDeleteCanonicalNote = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))

vi.mock('@/lib/notes/service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/notes/service')>()
  return {
    ...original,
    getCanonicalNote: (...args: unknown[]) => mockGetCanonicalNote(...args),
    patchCanonicalNote: (...args: unknown[]) => mockPatchCanonicalNote(...args),
    softDeleteCanonicalNote: (...args: unknown[]) => mockSoftDeleteCanonicalNote(...args),
  }
})

import { NotesServiceError } from '@/lib/notes/service'
import { DELETE, GET, PATCH } from './route'

const NOTE_ID = '10000000-0000-4000-8000-000000000001'
const params = Promise.resolve({ noteId: NOTE_ID })
const note = {
  id: NOTE_ID,
  title: 'Calculus',
  content_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'x^2' } }] }] },
  content_markdown: '$x^2$',
  plain_text: '$x^2$',
  excerpt: '$x^2$',
  course_name: 'MATH 201',
  tags: ['exam'],
  is_pinned: true,
  archived_at: null,
  version: 3,
  created_at: '2026-07-15T00:00:00.000Z',
  updated_at: '2026-07-15T00:01:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ supabase: { from: vi.fn() }, user: { id: 'user-1' } })
})

describe('/api/notes/[noteId]', () => {
  it('returns the full note with a version ETag', async () => {
    mockGetCanonicalNote.mockResolvedValue(note)
    const response = await GET(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}`), { params })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toBe('"note-3"')
    expect(body.note).toMatchObject({ content_json: note.content_json, plain_text: '$x^2$', excerpt: '$x^2$', archived: false })
  })

  it('passes the native autosave contract and returns the new version', async () => {
    mockPatchCanonicalNote.mockResolvedValue({ note: { ...note, title: 'Updated', version: 4 }, idempotent: false })
    const response = await PATCH(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expected_version: 3,
        title: 'Updated',
        course_name: 'MATH 201',
        tags: ['exam'],
        content_json: note.content_json,
      }),
    }), { params })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.note.version).toBe(4)
    expect(mockPatchCanonicalNote).toHaveBeenCalledWith(expect.objectContaining({
      noteId: NOTE_ID,
      input: expect.objectContaining({ expected_version: 3, title: 'Updated' }),
    }))
  })

  it('keeps 409 as the optimistic conflict signal', async () => {
    mockPatchCanonicalNote.mockRejectedValue(new NotesServiceError('NOTE_VERSION_CONFLICT', 'This note was updated somewhere else'))
    const response = await PATCH(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expected_version: 3, title: 'Stale write' }),
    }), { params })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('NOTE_VERSION_CONFLICT')
  })

  it('soft deletes an owned note', async () => {
    mockSoftDeleteCanonicalNote.mockResolvedValue({ id: NOTE_ID, deleted_at: '2026-07-15T01:00:00.000Z' })
    const response = await DELETE(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}`, { method: 'DELETE' }), { params })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, deleted: { id: NOTE_ID } })
  })
})
