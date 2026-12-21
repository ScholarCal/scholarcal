# Voice Assistant Capture and Transcription Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)  
**Status:** Target, normative

## 1. Capture transport

When `MediaRecorder` and microphone capture are available, recorded audio sent
to ScholarCal's authenticated transcription route is authoritative. Browser
`SpeechRecognition` is a fallback only for clients that cannot record audio.
It MUST NOT run alongside recorder-backed capture: Chromium/Electron vendor
recognition can emit a `network` failure even while the microphone and recorded
audio are healthy.

The recorder's actual MIME/container type controls upload naming. Requested
types are only preferences because Safari/iOS may substitute MP4.

## 2. Lifecycle and failure handling

Manual stop, VAD stop, cancellation, permission denial, track end, recorder
error, component teardown, and transcription completion/failure all settle UI
state, release media tracks, intervals, analyzers, and audio contexts. A failed
attempt cannot leave the microphone control permanently starting/listening.

Transcription is authenticated, size bounded, timeout bounded, and returns
stable degraded/error semantics. A usable browser transcript may be returned
as an explicitly degraded fallback. No fallback or provider failure may be
represented as a server transcript.

## 3. Requirement index

| ID | Requirement |
|---|---|
| `VOI-001` | Recorder-backed server transcription MUST be preferred whenever available; vendor SpeechRecognition MUST run only as the no-recorder fallback. |
| `VOI-002` | Every capture terminal path MUST release microphone, recorder, VAD, interval, analyzer, and AudioContext state and leave the control retryable. |
| `VOI-003` | Audio uploads MUST use the recorder's actual supported container, enforce size/auth boundaries, and use bounded upstream timeouts. |
| `VOI-004` | Transcription responses MUST distinguish server success, explicit degraded browser fallback, retryable upstream failure, empty audio, and permission/capture failure. |
| `VOI-005` | A browser-vendor recognition `network` error MUST NOT stop or show failure for an otherwise healthy recorder-backed capture. |
