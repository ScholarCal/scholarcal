import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFrom = vi.fn()
const mockSupabase = { from: mockFrom }
const mockIsMeetingsV1Enabled = vi.fn(() => true)
const mockIngestTranscriptChunk = vi.fn()
const mockProcessMeetingArtifacts = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockSupabase,
}))
vi.mock('@/lib/meetings/featureFlags', () => ({
  isMeetingsV1Enabled: () => mockIsMeetingsV1Enabled(),
}))
vi.mock('@/lib/meetings/ingestion', () => ({
  ingestTranscriptChunk: (...args: any[]) => mockIngestTranscriptChunk(...args),
}))
vi.mock('@/lib/meetings/process', () => ({
  processMeetingArtifacts: (...args: any[]) => mockProcessMeetingArtifacts(...args),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockIsMeetingsV1Enabled.mockReturnValue(true)
  delete process.env.MEETINGS_WEBHOOK_SECRET
})

describe('POST /api/meetings/provider/callback', () => {
  it('TC-MTG-WEBHOOK-01: rejects request when signature is configured and invalid', async () => {
    process.env.MEETINGS_WEBHOOK_SECRET = 'secret'

    const req = new Request('http://localhost/api/meetings/provider/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-meetings-signature': 'bad' },
      body: JSON.stringify({ meeting_id: '11111111-1111-1111-1111-111111111111', event: 'transcript.ready' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('TC-MTG-WEBHOOK-02: ingests completed transcript payloads and triggers processing', async () => {
    process.env.MEETINGS_WEBHOOK_SECRET = 'secret'
    const payload = JSON.stringify({
      external_session_id: 'sess_123',
      transcript: {
        completed: true,
        text: 'Alice: We should ship Friday.\nBob: Agreed.',
      },
    })

    const maybeSingleMeeting = vi.fn(() => Promise.resolve({
      data: {
        id: '11111111-1111-1111-1111-111111111111',
        user_id: 'u1',
        metadata: {
          processing_options: {
            generate_summary: true,
            generate_recommendations: false,
            extract_action_items: true,
            style: 'briefing',
          },
        },
      },
      error: null,
    }))
    const contains = vi.fn(() => ({ maybeSingle: maybeSingleMeeting }))
    const meetingSelect = vi.fn(() => ({ contains }))

    const bridgeUpsert = vi.fn(() => Promise.resolve({ error: null }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select: meetingSelect }
      if (table === 'meeting_provider_bridge_status') return { upsert: bridgeUpsert }
      return { update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })) })) }
    })

    const { createHmac } = await import('crypto')
    const sig = createHmac('sha256', 'secret').update(payload).digest('hex')

    const req = new Request('http://localhost/api/meetings/provider/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-meetings-signature': sig },
      body: payload,
    })

    const res = await POST(req)

    expect(res.status).toBe(200)
    expect(contains).toHaveBeenCalledWith('metadata', { external_session_id: 'sess_123' })
    expect(mockIngestTranscriptChunk).toHaveBeenCalledWith({
      db: mockSupabase,
      meetingId: '11111111-1111-1111-1111-111111111111',
      userId: 'u1',
      segments: [
        { segment_index: 0, text: 'Alice: We should ship Friday.' },
        { segment_index: 1, text: 'Bob: Agreed.' },
      ],
      completed: true,
    })
    expect(bridgeUpsert).toHaveBeenCalledTimes(1)
    expect(mockProcessMeetingArtifacts).toHaveBeenCalledWith({
      db: mockSupabase,
      meetingId: '11111111-1111-1111-1111-111111111111',
      userId: 'u1',
      options: {
        generate_summary: true,
        generate_recommendations: false,
        extract_action_items: true,
        style: 'briefing',
      },
    })
  })

  it('TC-MTG-WEBHOOK-03: returns 503 when meetings feature is disabled', async () => {
    mockIsMeetingsV1Enabled.mockReturnValue(false)
    const req = new Request('http://localhost/api/meetings/provider/callback', { method: 'POST', body: '{}' })

    const res = await POST(req)
    expect(res.status).toBe(503)
  })
})
