import { describe, expect, it } from 'vitest'

import {
  isRecorderBackedCaptureActive,
  resolveRecordedMimeType,
  selectVoiceCaptureTransport,
  shouldStartBrowserSpeechRecognition,
} from './voiceCapturePolicy'

describe('voice capture transport policy', () => {
  it('prefers server transcription even when browser recognition is available', () => {
    expect(selectVoiceCaptureTransport(true, true)).toBe('server_recorder')
    expect(selectVoiceCaptureTransport(true, false)).toBe('server_recorder')
  })

  it('uses browser recognition only when MediaRecorder is unavailable', () => {
    expect(selectVoiceCaptureTransport(false, true)).toBe('browser_recognition')
    expect(selectVoiceCaptureTransport(false, false)).toBe('unsupported')
  })

  it('keeps recorder-backed capture authoritative when preview recognition ends', () => {
    expect(isRecorderBackedCaptureActive('recording')).toBe(true)
    expect(isRecorderBackedCaptureActive('paused')).toBe(true)
    expect(isRecorderBackedCaptureActive('inactive')).toBe(false)
    expect(isRecorderBackedCaptureActive(null)).toBe(false)
  })

  it('does not start vendor speech recognition beside a server recording', () => {
    expect(shouldStartBrowserSpeechRecognition('server_recorder')).toBe(false)
    expect(shouldStartBrowserSpeechRecognition('browser_recognition')).toBe(true)
    expect(shouldStartBrowserSpeechRecognition('unsupported')).toBe(false)
  })
})

describe('resolveRecordedMimeType', () => {
  it('prefers the recorder actual container over the requested one', () => {
    // Safari/iOS ignores the requested webm and records mp4; the upload must
    // be labeled with what was actually recorded or the STT provider rejects it.
    expect(resolveRecordedMimeType('audio/mp4', 'audio/webm;codecs=opus')).toBe('audio/mp4')
  })

  it('falls back to the requested type when the recorder reports none', () => {
    expect(resolveRecordedMimeType('', 'audio/webm;codecs=opus')).toBe('audio/webm;codecs=opus')
    expect(resolveRecordedMimeType(undefined, 'audio/ogg;codecs=opus')).toBe('audio/ogg;codecs=opus')
  })

  it('defaults to audio/webm when nothing is known', () => {
    expect(resolveRecordedMimeType('', '')).toBe('audio/webm')
    expect(resolveRecordedMimeType(null, null)).toBe('audio/webm')
  })
})
