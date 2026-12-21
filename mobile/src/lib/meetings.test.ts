import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  postJson: vi.fn(),
  postForm: vi.fn(),
  apiJson: vi.fn(),
}))
vi.mock('./api', () => api)
const pcm = vi.hoisted(() => ({ startPcmTap: vi.fn() }))
vi.mock('./pcmTap', () => pcm)
const nativeRecorder = vi.hoisted(() => ({
  nativeCaptureAvailable: vi.fn(() => false),
  startNativeCapture: vi.fn(),
}))
vi.mock('./nativeMeetingRecorder', () => nativeRecorder)
const recorderModule = vi.hoisted(() => ({
  audioFileExtension: () => 'm4a',
  startChunkedAudioRecorder: vi.fn(),
}))
vi.mock('./audioRecorder', () => recorderModule)

import {
  discardMeetingRecording,
  finishMeetingRecording,
  moveLiveTap,
  startMeetingRecording,
  type MeetingRecordingSession,
} from './meetings'

/** MTG-022: a failed save on the iPhone must stay retryable. */
function session(): MeetingRecordingSession {
  return {
    meetingId: 'meeting-1',
    startedAtMs: Date.now() - 30_000,
    recorder: { mimeType: 'audio/mp4', stream: {} as MediaStream, stop: vi.fn()
      // Like the real recorder: the final segment is handed over once.
      .mockResolvedValueOnce(new Blob(['final'], { type: 'audio/mp4' }))
      .mockResolvedValue(null) },
    uploadChain: { current: Promise.resolve() },
    failedUploads: { current: [] },
    lastUploadError: { current: null },
    nextSegmentIndex: { current: 1 },
    nextSegmentStartMs: { current: 15_000 },
  }
}

const stopCalls = () => api.postJson.mock.calls.filter(([path]) => String(path).endsWith('/stop'))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  api.postJson.mockReset().mockResolvedValue({})
  api.postForm.mockReset()
})

it('honors the server plan denial before opening either microphone', async () => {
  const denial = Object.assign(new Error('Weekly meeting limit reached'), { status: 429 })
  api.postJson.mockRejectedValueOnce(denial)
  nativeRecorder.startNativeCapture.mockClear()
  recorderModule.startChunkedAudioRecorder.mockClear()
  await expect(startMeetingRecording()).rejects.toBe(denial)
  expect(nativeRecorder.startNativeCapture).not.toHaveBeenCalled()
  expect(recorderModule.startChunkedAudioRecorder).not.toHaveBeenCalled()
})

describe('finishMeetingRecording', () => {
  it('TC-MOB-MTG-01: an upload that keeps failing leaves the server session open for Retry', async () => {
    api.postForm.mockRejectedValue(new Error('The network connection was lost.'))
    const recording = session()

    const finishing = finishMeetingRecording(recording)
    const settled = finishing.catch((error) => error)
    await vi.runAllTimersAsync()
    expect(await settled).toBeInstanceOf(Error)

    expect(stopCalls()).toHaveLength(0)
    expect(recording.failedUploads.current).toHaveLength(1)

    // Back online: Retry uploads the retained segment and finalizes.
    api.postForm.mockReset().mockResolvedValue({})
    const retry = finishMeetingRecording(recording)
    await vi.runAllTimersAsync()
    await retry
    expect(api.postForm).toHaveBeenCalledTimes(1)
    expect(stopCalls()).toEqual([['/api/meetings/meeting-1/stop', expect.objectContaining({ finalize: true })]])
  })

  it('TC-MOB-MTG-02: discarding cancels the server session and releases the microphone', async () => {
    const recording = session()
    await discardMeetingRecording(recording)
    expect(recording.recorder?.stop).toHaveBeenCalled()
    expect(stopCalls()).toEqual([['/api/meetings/meeting-1/stop', expect.objectContaining({ finalize: false })]])
  })
})

describe('moveLiveTap', () => {
  it('TC-MOB-MTG-03: live captions follow the reopened microphone (MTG-024)', async () => {
    const recording = session()
    const oldTap = { stop: vi.fn(async () => {}) }
    const newTap = { stop: vi.fn(async () => {}) }
    const socket = { send: vi.fn(), close: vi.fn() }
    recording.liveSocket = socket as unknown as MeetingRecordingSession['liveSocket']
    recording.liveTap = oldTap as unknown as MeetingRecordingSession['liveTap']
    pcm.startPcmTap.mockImplementation(async (_stream: MediaStream, onPcm: (frame: unknown) => void) => {
      onPcm('frame')
      return newTap
    })
    const reopened = { id: 'reopened' } as unknown as MediaStream

    await moveLiveTap(recording, reopened)

    expect(oldTap.stop).toHaveBeenCalled()
    expect(pcm.startPcmTap).toHaveBeenCalledWith(reopened, expect.any(Function))
    expect(socket.send).toHaveBeenCalledWith('frame')
    expect(recording.liveTap).toBe(newTap)
  })

  it('TC-MOB-MTG-04: without a caption socket nothing is opened', async () => {
    pcm.startPcmTap.mockClear()
    await moveLiveTap(session(), {} as MediaStream)
    expect(pcm.startPcmTap).not.toHaveBeenCalled()
  })
})

/** MTG-027: on the iPhone the native recorder captures through a lock. */
describe('native capture', () => {
  function nativeCapture(results: Array<{ segments: number; uploaded: number; failed: number }>) {
    const stop = vi.fn().mockResolvedValueOnce(results[0])
    for (const result of results.slice(1)) stop.mockResolvedValueOnce(result)
    return {
      startedAtMs: Date.now(),
      stop,
      retryUploads: vi.fn().mockResolvedValue(results[results.length - 1]),
      discard: vi.fn(async () => {}),
    }
  }

  beforeEach(() => {
    api.postJson.mockReset().mockImplementation(async (path: string) => (
      path === '/api/meetings/start' ? { data: { meeting_id: 'meeting-9' } } : {}
    ))
    recorderModule.startChunkedAudioRecorder.mockReset()
    nativeRecorder.startNativeCapture.mockReset()
    nativeRecorder.nativeCaptureAvailable.mockReset().mockReturnValue(true)
  })

  it('TC-MOB-NAT-01: the iPhone records natively, without the web recorder', async () => {
    const native = nativeCapture([{ segments: 3, uploaded: 3, failed: 0 }])
    nativeRecorder.startNativeCapture.mockResolvedValue(native)
    const onInterrupted = vi.fn()

    const recording = await startMeetingRecording(undefined, { onInterrupted })

    expect(nativeRecorder.startNativeCapture).toHaveBeenCalledWith('meeting-9', expect.objectContaining({ onInterrupted }))
    expect(recorderModule.startChunkedAudioRecorder).not.toHaveBeenCalled()
    expect(recording.native).toBe(native)
    expect(recording.recorder).toBeNull()

    await finishMeetingRecording(recording)
    expect(native.stop).toHaveBeenCalledTimes(1)
    expect(stopCalls()).toEqual([['/api/meetings/meeting-9/stop', expect.objectContaining({ finalize: true })]])
    expect(native.discard).toHaveBeenCalled()
  })

  it('TC-MOB-NAT-02: segments still on the phone keep the meeting open for Retry', async () => {
    const native = nativeCapture([
      { segments: 4, uploaded: 2, failed: 2 },
      { segments: 4, uploaded: 4, failed: 0 },
    ])
    native.retryUploads.mockReset().mockResolvedValueOnce({ segments: 4, uploaded: 2, failed: 2 })
    nativeRecorder.startNativeCapture.mockResolvedValue(native)
    const recording = await startMeetingRecording()

    await expect(finishMeetingRecording(recording)).rejects.toThrow(/still on this iPhone/)
    expect(stopCalls()).toHaveLength(0)
    expect(native.discard).not.toHaveBeenCalled()

    // Retry: the plugin's stop is repeatable and now reports everything sent.
    await finishMeetingRecording(recording)
    expect(stopCalls()).toEqual([['/api/meetings/meeting-9/stop', expect.objectContaining({ finalize: true })]])
  })

  it('TC-MOB-NAT-03: no audio at all cancels the meeting', async () => {
    const native = nativeCapture([{ segments: 0, uploaded: 0, failed: 0 }])
    nativeRecorder.startNativeCapture.mockResolvedValue(native)
    const recording = await startMeetingRecording()

    await expect(finishMeetingRecording(recording)).rejects.toThrow(/no meeting audio/)
    expect(stopCalls()).toEqual([['/api/meetings/meeting-9/stop', expect.objectContaining({ finalize: false })]])
    expect(native.discard).toHaveBeenCalled()
  })

  it('TC-MOB-NAT-04: if the native recorder cannot start, the web recorder still records', async () => {
    nativeRecorder.startNativeCapture.mockRejectedValue(new Error('plugin missing'))
    const webRecorder = { mimeType: 'audio/mp4', stream: {} as MediaStream, stop: vi.fn() }
    recorderModule.startChunkedAudioRecorder.mockResolvedValue(webRecorder)
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const recording = await startMeetingRecording()

    expect(recording.native).toBeNull()
    expect(recording.recorder).toBe(webRecorder)
  })

  it('TC-MOB-NAT-05: discarding deletes what the native recorder holds and cancels the meeting', async () => {
    const native = nativeCapture([{ segments: 1, uploaded: 0, failed: 1 }])
    nativeRecorder.startNativeCapture.mockResolvedValue(native)
    const recording = await startMeetingRecording()

    await discardMeetingRecording(recording)
    expect(native.discard).toHaveBeenCalled()
    expect(stopCalls()).toEqual([['/api/meetings/meeting-9/stop', expect.objectContaining({ finalize: false })]])
  })
})
