import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockListRevisions = vi.fn()
const mockCheckpoint = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args) }))
vi.mock('@/lib/notes/service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/notes/service')>()
  return {
    ...original,
    listCanonicalNoteRevisions: (...args: unknown[]) => mockListRevisions(...args),
    checkpointCanonicalNote: (...args: unknown[]) => mockCheckpoint(...args),
  }
})

import { GET, POST } from './route'

const NOTE_ID = '10000000-0000-4000-8000-000000000001'
const params = Promise.resolve({ noteId: NOTE_ID })

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
})

describe('/api/notes/[noteId]/revisions', () => {
  it('lists lightweight checkpoint metadata by default', async () => {
    mockListRevisions.mockResolvedValue({ revisions: [{ id: 'r1', note_id: NOTE_ID, version: 4, reason: 'manual' }] })
    const response = await GET(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}/revisions`), { params })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ revisions: [{ version: 4, reason: 'manual' }] })
    expect(mockListRevisions).toHaveBeenCalledWith(expect.objectContaining({ query: { limit: 25 } }))
  })

  it('creates an explicit checkpoint and does not imply per-keystroke history', async () => {
    mockCheckpoint.mockResolvedValue({
      revision: { id: 'r1', note_id: NOTE_ID, version: 4, reason: 'manual' },
      created: true,
    })
    const response = await POST(new Request(`https://scholarcal.com/api/notes/${NOTE_ID}/revisions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expected_version: 4, reason: 'manual' }),
    }), { params })

    expect(response.status).toBe(201)
    expect(mockCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
      noteId: NOTE_ID,
      input: { expected_version: 4, reason: 'manual' },
    }))
  })
})
