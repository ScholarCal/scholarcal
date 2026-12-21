// PROTECTED SURFACE — do not change this without doing X.
// Invariant: server-backed MediaRecorder audio is authoritative whenever
// available; browser speech recognition's provider lifecycle must never stop
// or invalidate the recorded audio, and a Safari/iOS mimeType mismatch must
// not cause the STT provider to reject the upload.
// Governing requirement(s): VOI-001..005 (docs/spec/voice-assistant.md).
// Regression tests: voiceCapturePolicy.test.ts, lib/voice/*.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

export type VoiceCaptureTransport = 'server_recorder' | 'browser_recognition' | 'unsupported'

/** Server-backed MediaRecorder audio is authoritative whenever available.
 * Browser speech recognition may still supply a live preview, but its provider
 * network lifecycle must never stop or invalidate the recorded audio. */
export function selectVoiceCaptureTransport(
  mediaRecorderSupported: boolean,
  speechRecognitionSupported: boolean,
): VoiceCaptureTransport {
  if (mediaRecorderSupported) return 'server_recorder'
  if (speechRecognitionSupported) return 'browser_recognition'
  return 'unsupported'
}

export function isRecorderBackedCaptureActive(state: string | null | undefined): boolean {
  return state === 'recording' || state === 'paused'
}

/** Browser SpeechRecognition depends on a browser-vendor network service and
 * is especially unreliable in Electron. Never start it alongside a healthy
 * MediaRecorder capture: the server transcript is authoritative and the
 * vendor's `network` error must not leak into recorder-backed UI. */
export function shouldStartBrowserSpeechRecognition(
  transport: VoiceCaptureTransport,
): boolean {
  return transport === 'browser_recognition'
}

/** Container type to label a recorded audio blob/upload with. The recorder's
 * actual mimeType is authoritative — Safari/iOS may ignore the requested type
 * and fall back to audio/mp4 — and mislabeling makes the STT provider reject
 * the upload. Falls back to the requested type, then a safe webm default. */
export function resolveRecordedMimeType(
  actualMimeType: string | null | undefined,
  requestedMimeType: string | null | undefined,
): string {
  return (actualMimeType || '').trim()
    || (requestedMimeType || '').trim()
    || 'audio/webm'
}
