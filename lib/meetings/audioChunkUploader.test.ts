import { describe, expect, it } from 'vitest'

import { AudioUploadError, httpAudioChunkUploader } from './audioChunkUploader'
import type { PendingAudioUpload } from './recordingSession'

const task: PendingAudioUpload = {
  meetingId: 'm1',
  blob: new Blob(['audio']),
  mimeType: 'audio/webm',
  segmentIndex: 0,
  completed: false,
  startedAtMs: 0,
  endedAtMs: 60_000,
}

function respond(status: number, body: Record<string, unknown>) {
  return (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
}

async function uploadError(status: number, body: Record<string, unknown>): Promise<AudioUploadError> {
  try {
    await httpAudioChunkUploader(respond(status, body)).upload(task)
  } catch (error) {
    return error as AudioUploadError
  }
  throw new Error('expected the upload to fail')
}

describe('httpAudioChunkUploader conflict handling (MTG-022)', () => {
  it('TC-MTG-UPL-01: a held lease is worth waiting for', async () => {
    const error = await uploadError(409, { code: 'AUDIO_SEGMENT_IN_PROGRESS', retry_after_seconds: 2 })
    expect(error.claimHeld).toBe(true)
    expect(error.retryAfterSeconds).toBe(2)
  })

  it('TC-MTG-UPL-02: a meeting that stopped accepting audio is not retried as a lease', async () => {
    expect((await uploadError(409, { code: 'AUDIO_MEETING_NOT_ACTIVE' })).claimHeld).toBe(false)
    expect((await uploadError(409, { code: 'AUDIO_SEGMENT_INDEX_CONFLICT' })).claimHeld).toBe(false)
  })
})
