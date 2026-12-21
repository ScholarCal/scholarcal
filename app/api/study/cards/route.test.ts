import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockGetStudyDeck = vi.fn()
const mockRecordReview = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/study/studyDeck', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/study/studyDeck')>()
  return {
    ...original,
    getStudyDeck: (...args: unknown[]) => mockGetStudyDeck(...args),
    recordReview: (...args: unknown[]) => mockRecordReview(...args),
  }
})

import { GET } from './route'
import { POST } from './review/route'
import { StudyDeckError } from '@/lib/study/studyDeck'

const NOTE_ID = '10000000-0000-4000-8000-000000000001'
const db = { from: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
})

describe('GET /api/study/cards (STD-002)', () => {
  it('TC-STD-API-01 requires a session', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    expect((await GET(new Request('https://scholarcal.com/api/study/cards'))).status).toBe(401)
  })

  it('TC-STD-API-02 passes the search, mode and limit through for the caller', async () => {
    mockGetStudyDeck.mockResolvedValue({ mode: 'search', query: 'entropy', cards: [], due_count: 0, new_count: 0, total_cards: 0 })
    const response = await GET(new Request('https://scholarcal.com/api/study/cards?q=entropy&limit=5'))
    expect(response.status).toBe(200)
    expect(mockGetStudyDeck).toHaveBeenCalledWith({ db, userId: 'user-1', query: 'entropy', mode: undefined, limit: 5, onMissingMeetingCards: expect.any(Function) })
    expect(await response.json()).toMatchObject({ success: true, mode: 'search' })
  })

  it('TC-STD-API-03 rejects unknown parameters', async () => {
    expect((await GET(new Request('https://scholarcal.com/api/study/cards?user_id=x'))).status).toBe(400)
  })
})

describe('POST /api/study/cards/review (STD-003)', () => {
  const post = (body: unknown) => POST(new Request('https://scholarcal.com/api/study/cards/review', { method: 'POST', body: JSON.stringify(body) }))

  it('TC-STD-API-04 grades the caller\'s card', async () => {
    mockRecordReview.mockResolvedValue({ card_key: `n:${NOTE_ID}:x`, status: 'scheduled', interval_days: 1 })
    const response = await post({ card_key: `n:${NOTE_ID}:x`, note_id: NOTE_ID, grade: 'good' })
    expect(response.status).toBe(200)
    expect(mockRecordReview).toHaveBeenCalledWith({ db, userId: 'user-1', noteId: NOTE_ID, cardKey: `n:${NOTE_ID}:x`, grade: 'good' })
  })

  it('TC-STD-API-05 validates the grade and maps a missing note to 404', async () => {
    expect((await post({ card_key: `n:${NOTE_ID}:x`, note_id: NOTE_ID, grade: 'meh' })).status).toBe(400)
    mockRecordReview.mockRejectedValue(new StudyDeckError('STUDY_NOTE_NOT_FOUND', 'Note not found.'))
    expect((await post({ card_key: `n:${NOTE_ID}:x`, note_id: NOTE_ID, grade: 'again' })).status).toBe(404)
  })
})
