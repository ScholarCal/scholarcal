import { describe, expect, it } from 'vitest'
import {
  RECORDING_REQUEST_TTL_MS,
  createRecordingRequest,
  decideRecordingRequest,
  getRecordingRequest,
  pendingRecordingRequestForCompanion,
} from './recordingRequests'
import { fakeRecordingDb } from './testFakeDb'

const OWNER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-11-19T15:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const connected = { presence: [{ user_id: OWNER, last_seen_at: ago(30_000) }] }

function create(db: ReturnType<typeof fakeRecordingDb>, overrides: Partial<Parameters<typeof createRecordingRequest>[0]> = {}) {
  return createRecordingRequest({
    db, userId: OWNER, companionAllowed: true, origin: 'https://scholarcal.com', now: NOW,
    request: { title: 'Design review', requester: 'Warden', participants: ['Ana'] },
    ...overrides,
  })
}

describe('agent companion recording requests (CMP-REC-001..005)', () => {
  it('TC-CMP-REC-01: a Free owner gets no_companion with the upgrade code and download link', async () => {
    const db = fakeRecordingDb(connected)
    const result = await create(db, { companionAllowed: false })
    expect(result.status).toBe(403)
    expect(result.body).toMatchObject({ status: 'no_companion', code: 'COMPANION_UPGRADE_REQUIRED', download_url: 'https://scholarcal.com/download' })
    expect(db.tables.companion_recording_requests).toHaveLength(0)
  })

  it('TC-CMP-REC-02: no companion seen recently → NO_COMPANION with the /download funnel, nothing stored', async () => {
    for (const presence of [[], [{ user_id: OWNER, last_seen_at: ago(10 * 60_000) }], [{ user_id: OTHER, last_seen_at: ago(1000) }]]) {
      const db = fakeRecordingDb({ presence })
      const result = await create(db)
      expect(result.status).toBe(409)
      expect(result.body).toMatchObject({ status: 'no_companion', code: 'NO_COMPANION', download_url: 'https://scholarcal.com/download' })
      expect(db.tables.companion_recording_requests).toHaveLength(0)
    }
  })

  it('TC-CMP-REC-03: files one pending request that expires in 2 minutes and returns status only', async () => {
    const db = fakeRecordingDb(connected)
    const result = await create(db)
    expect(result.status).toBe(202)
    expect(result.body).toMatchObject({ status: 'pending', title: 'Design review', expires_at: new Date(NOW.getTime() + RECORDING_REQUEST_TTL_MS).toISOString() })
    expect(Object.keys(result.body).sort()).toEqual(['created_at', 'decided_at', 'expires_at', 'id', 'message', 'status', 'title'])
    expect(db.tables.companion_recording_requests[0]).toMatchObject({ user_id: OWNER, requester_label: 'Warden', participants: ['Ana'] })
  })

  it('TC-CMP-REC-04: one pending at a time; a stale pending one is expired first', async () => {
    const db = fakeRecordingDb(connected)
    expect((await create(db)).status).toBe(202)
    const second = await create(db)
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('REQUEST_ALREADY_PENDING')

    const stale = fakeRecordingDb({ ...connected, requests: [{ id: 'old', user_id: OWNER, status: 'pending', title: 't', requester_label: 'W', created_at: ago(5 * 60_000), expires_at: ago(3 * 60_000), decided_at: null }] })
    expect((await create(stale)).status).toBe(202)
    expect(stale.tables.companion_recording_requests[0].status).toBe('expired')
  })

  it('TC-CMP-REC-05: at most 5 requests per 10 minutes per owner', async () => {
    const recent = Array.from({ length: 5 }, (_, index) => ({ id: `r${index}`, user_id: OWNER, status: 'declined', title: 't', requester_label: 'W', created_at: ago(60_000 * (index + 1)), expires_at: ago(0), decided_at: ago(0) }))
    const db = fakeRecordingDb({ ...connected, requests: [...recent, { id: 'x', user_id: OTHER, status: 'declined', created_at: ago(1000), expires_at: ago(0) }] })
    const result = await create(db)
    expect(result.status).toBe(429)
    expect(result.body.code).toBe('RATE_LIMITED')
  })

  it('TC-CMP-REC-06: a calendar event id must belong to the owner', async () => {
    const db = fakeRecordingDb({ ...connected, events: [{ id: 'evt-other', user_id: OTHER }] })
    const result = await create(db, { request: { title: 'Sync', calendarEventId: 'evt-other' } })
    expect(result.status).toBe(404)
    expect(result.body.code).toBe('EVENT_NOT_FOUND')
  })

  it('TC-CMP-REC-07: status reads are owner-scoped and an unanswered request reads as expired after 2 minutes', async () => {
    const db = fakeRecordingDb(connected)
    const created = await create(db)
    const id = String(created.body.id)
    expect((await getRecordingRequest(db, OTHER, id, NOW)).status).toBe(404)
    expect((await getRecordingRequest(db, OWNER, id, NOW)).body.status).toBe('pending')
    const later = new Date(NOW.getTime() + RECORDING_REQUEST_TTL_MS + 1)
    expect((await getRecordingRequest(db, OWNER, id, later)).body.status).toBe('expired')
    expect(await pendingRecordingRequestForCompanion(db, OWNER, later)).toBeNull()
  })

  it('TC-CMP-REC-08: only the owner\u2019s companion answer moves a live request; declined after expiry is refused', async () => {
    const db = fakeRecordingDb(connected)
    const id = String((await create(db)).body.id)
    expect(await pendingRecordingRequestForCompanion(db, OWNER, NOW)).toEqual({ id, title: 'Design review', requester: 'Warden', expiresAt: new Date(NOW.getTime() + RECORDING_REQUEST_TTL_MS).toISOString() })
    expect((await decideRecordingRequest(db, OTHER, id, 'started', NOW)).status).toBe(409)
    const late = new Date(NOW.getTime() + RECORDING_REQUEST_TTL_MS + 1000)
    expect((await decideRecordingRequest(db, OWNER, id, 'declined', late)).status).toBe(409)
    // A Start clicked just before expiry still records its outcome.
    const started = await decideRecordingRequest(db, OWNER, id, 'started', late)
    expect(started.status).toBe(200)
    expect(started.body.status).toBe('started')
    expect((await decideRecordingRequest(db, OWNER, id, 'declined', NOW)).status).toBe(409)
  })

  it('TC-CMP-REC-09: every query carries the owner filter', async () => {
    const db = fakeRecordingDb(connected)
    const id = String((await create(db)).body.id)
    await getRecordingRequest(db, OWNER, id, NOW)
    await pendingRecordingRequestForCompanion(db, OWNER, NOW)
    await decideRecordingRequest(db, OWNER, id, 'declined', NOW)
    for (const { filters } of db.filtersSeen.filter(({ table }) => table !== 'user_events')) {
      if (filters.length === 0) continue // the insert itself carries user_id
      expect(filters).toContainEqual({ op: 'eq', column: 'user_id', value: OWNER })
    }
  })
})
