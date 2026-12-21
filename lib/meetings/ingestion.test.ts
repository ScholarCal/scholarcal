import { describe, expect, it, vi } from 'vitest'
import { ingestTranscriptChunk } from './ingestion'

describe('meetings ingestion', () => {
  it('TC-MTG-INGEST-01: upserts transcript segments and marks transcript ready when completed', async () => {
    const upsert = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const from = vi.fn((table: string) => {
      if (table === 'meeting_transcript_segments') return { upsert }
      return { update }
    })

    await ingestTranscriptChunk({
      db: { from } as any,
      meetingId: '5d9addf4-1604-4778-b6e0-8f14468f3739',
      userId: '98f73782-f435-47a0-8eb4-0ee2995046d2',
      completed: true,
      segments: [
        { segment_index: 0, text: 'Alice: We should ship Friday.' },
        { segment_index: 1, text: 'Bob: Agreed.' },
      ],
    })

    expect(upsert).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({ transcript_status: 'ready' })
  })

  it('TC-MTG-INGEST-02: marks transcript failed when segment insert fails', async () => {
    const upsert = vi.fn(() => Promise.resolve({ error: { message: 'insert failed' } }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const from = vi.fn((table: string) => {
      if (table === 'meeting_transcript_segments') return { upsert }
      return { update }
    })

    await expect(
      ingestTranscriptChunk({
        db: { from } as any,
        meetingId: '5d9addf4-1604-4778-b6e0-8f14468f3739',
        userId: '98f73782-f435-47a0-8eb4-0ee2995046d2',
        completed: true,
        segments: [{ segment_index: 0, text: 'Hello' }],
      }),
    ).rejects.toThrow('insert failed')

    expect(update).toHaveBeenCalledWith({ transcript_status: 'failed' })
  })

  it('TC-MTG-INGEST-03: marks transcript processing when chunk batch is not final', async () => {
    const upsert = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const from = vi.fn((table: string) => {
      if (table === 'meeting_transcript_segments') return { upsert }
      return { update }
    })

    await ingestTranscriptChunk({
      db: { from } as any,
      meetingId: '5d9addf4-1604-4778-b6e0-8f14468f3739',
      userId: '98f73782-f435-47a0-8eb4-0ee2995046d2',
      completed: false,
      segments: [{ segment_index: 1, text: 'still streaming' }],
    })

    expect(update).toHaveBeenCalledWith({ transcript_status: 'processing' })
  })
})
