import { expect, it, vi } from 'vitest'
import { findCompanionMeeting, readCompanionInsights, readCompanionTranscript } from './companionInsights'

it('finds an existing browser recording through the signed-in meetings endpoint', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [{ id: 'lecture', status: 'recording' }] }))
  const signal = new AbortController().signal
  expect(await findCompanionMeeting(signal, request)).toBe('lecture')
  expect(request).toHaveBeenCalledWith('/api/meetings?status=recording&limit=1', { signal, cache: 'no-store' })
  request.mockResolvedValue(Response.json({ data: [] }))
  expect(await findCompanionMeeting(signal, request)).toBeNull()
})

it('reads transcript segments separately so a failed insights request cannot hide the transcript', async () => {
  const signal = new AbortController().signal
  const segments = [{ segment_index: 3, text: 'Regularization reduces model complexity.' }]
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: segments }))
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ insights: { topics: ['Regularization'], questions: ['How does it change complexity?'], action_items: [] } }))
  expect(await readCompanionTranscript('lecture', 2, signal, request)).toEqual(segments)
  expect(request).toHaveBeenCalledWith('/api/meetings/lecture/transcript?after_index=2', { signal, cache: 'no-store' })
  expect(await readCompanionInsights('lecture', segments, 'lecture', signal, request)).toBeNull()
  expect(await readCompanionInsights('lecture', segments, 'lecture', signal, request)).toMatchObject({
    questions: ['How does it change complexity?'],
  })
})

it('TC-CMP-STALE-01: ignores a recording row too old to still be capturing (MTG-025)', async () => {
  const signal = new AbortController().signal
  const now = Date.parse('2026-11-20T12:00:00Z')
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'orphan', status: 'recording', started_at: '2026-11-20T08:00:00Z' }] }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'live', status: 'recording', started_at: '2026-11-20T10:00:00Z' }] }))
  expect(await findCompanionMeeting(signal, request, now)).toBeNull()
  expect(await findCompanionMeeting(signal, request, now)).toBe('live')
})

it('TC-CMP-STALE-02: stops following a meeting that has received nothing for 5 minutes (MTG-025)', async () => {
  const signal = new AbortController().signal
  const now = Date.parse('2026-11-20T12:00:00Z')
  const row = (extra: Record<string, unknown>) => Response.json({ data: [{ id: 'm', status: 'recording', started_at: '2026-11-20T11:30:00Z', ...extra }] })
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(row({ last_activity_at: '2026-11-20T11:40:00Z' }))
    .mockResolvedValueOnce(row({ last_activity_at: '2026-11-20T11:58:30Z' }))
    .mockResolvedValueOnce(row({ last_activity_at: null }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'new', status: 'recording', started_at: '2026-11-20T11:58:00Z', last_activity_at: null }] }))
    .mockResolvedValueOnce(row({}))
  expect(await findCompanionMeeting(signal, request, now)).toBeNull()
  expect(await findCompanionMeeting(signal, request, now)).toBe('m')
  // No audio ever and started 30 minutes ago: abandoned.
  expect(await findCompanionMeeting(signal, request, now)).toBeNull()
  // Just started, first segment not uploaded yet.
  expect(await findCompanionMeeting(signal, request, now)).toBe('new')
  // An older server without the field keeps the previous behaviour.
  expect(await findCompanionMeeting(signal, request, now)).toBe('m')
})
