import { describe, expect, it } from 'vitest'

import {
  MIN_CHUNK_BYTES,
  SILENCE_FLOOR_CHUNKS,
  decideChunkUpload,
  describeSilentRecording,
  type ChunkContext,
} from './chunkUploadPolicy'

function chunk(overrides: Partial<ChunkContext> = {}): ChunkContext {
  return {
    byteSize: 50_000,
    hadSpeech: true,
    isFinal: false,
    hasAnalyser: true,
    consecutiveSilentChunks: 0,
    uploadedChunks: 0,
    // Default to a meter that has proven itself, so each test states the
    // interesting condition rather than restating the boring one.
    analyserHasEverDetectedSpeech: true,
    ...overrides,
  }
}

describe('the gate still does its job', () => {
  it('TC-CUP-01: uploads a chunk with speech', () => {
    expect(decideChunkUpload(chunk())).toEqual({ upload: true, reason: 'has_speech' })
  })

  it('TC-CUP-02: skips a silent chunk once something has already uploaded', () => {
    // Whisper invents confident sentences out of near-silence, which is the
    // whole reason this gate exists.
    expect(decideChunkUpload(chunk({ hadSpeech: false, uploadedChunks: 4 })))
      .toEqual({ upload: false, reason: 'silent' })
  })

  it('TC-CUP-03: skips a chunk that is only a container header', () => {
    expect(decideChunkUpload(chunk({ byteSize: MIN_CHUNK_BYTES - 1 })))
      .toEqual({ upload: false, reason: 'empty' })
  })
})

describe('a recording can no longer discard all of itself', () => {
  it('TC-CUP-04a: a meter that has never registered sound cannot veto anything', () => {
    // The load-bearing rule. A deaf meter reports silence forever, and every
    // recording it gates is lost in full — which is what happened four times
    // across three weeks.
    expect(decideChunkUpload(chunk({
      hadSpeech: false,
      analyserHasEverDetectedSpeech: false,
      consecutiveSilentChunks: 0,
    }))).toEqual({ upload: true, reason: 'analyser_unproven' })
  })

  it('TC-CUP-04b: a deaf meter cannot regain its veto once something transcribes', () => {
    // The hole in the first version of this fix: it keyed on uploadedChunks === 0,
    // so one lucky chunk moved the counter off zero and handed the veto back.
    expect(decideChunkUpload(chunk({
      hadSpeech: false,
      analyserHasEverDetectedSpeech: false,
      uploadedChunks: 5,
      consecutiveSilentChunks: 40,
    }))).toEqual({ upload: true, reason: 'analyser_unproven' })
  })

  it('TC-CUP-04: sends one through after enough silent chunks with nothing uploaded', () => {
    // The reported failure: 19 consecutive chunks skipped, nothing uploaded, and
    // the user found out only when the session failed 23 minutes later.
    expect(decideChunkUpload(chunk({
      hadSpeech: false,
      uploadedChunks: 0,
      consecutiveSilentChunks: SILENCE_FLOOR_CHUNKS,
    }))).toEqual({ upload: true, reason: 'silence_floor' })
  })

  it('TC-CUP-05: the floor only applies while nothing has uploaded', () => {
    // Once speech is being captured, a genuinely quiet stretch is just quiet and
    // must not cost a call a minute.
    expect(decideChunkUpload(chunk({
      hadSpeech: false,
      uploadedChunks: 1,
      consecutiveSilentChunks: 50,
    }))).toEqual({ upload: false, reason: 'silent' })
  })

  it('TC-CUP-06: does not fire before the floor is reached', () => {
    expect(decideChunkUpload(chunk({
      hadSpeech: false,
      consecutiveSilentChunks: SILENCE_FLOOR_CHUNKS - 1,
    }))).toEqual({ upload: false, reason: 'silent' })
  })

  it('TC-CUP-07: no analyser means no basis for calling anything silent', () => {
    // Refusing to upload on a measurement that was never taken is how a whole
    // recording gets thrown away.
    expect(decideChunkUpload(chunk({ hadSpeech: false, hasAnalyser: false })))
      .toEqual({ upload: true, reason: 'has_speech' })
  })
})

describe('the final chunk', () => {
  it('TC-CUP-08: always uploads, because it settles the session', () => {
    expect(decideChunkUpload(chunk({ hadSpeech: false, isFinal: true })))
      .toEqual({ upload: true, reason: 'final_chunk' })
  })

  it('TC-CUP-09: uploads even when tiny', () => {
    expect(decideChunkUpload(chunk({ byteSize: 10, isFinal: true })))
      .toEqual({ upload: true, reason: 'final_chunk' })
  })
})

describe('telling the user', () => {
  it('TC-CUP-10: warns once silence has persisted with nothing captured', () => {
    expect(describeSilentRecording({ consecutiveSilentChunks: SILENCE_FLOOR_CHUNKS, uploadedChunks: 0 }))
      .toMatch(/no audio detected/i)
  })

  it('TC-CUP-11: stays quiet while the recording is working', () => {
    expect(describeSilentRecording({ consecutiveSilentChunks: 9, uploadedChunks: 2 })).toBeNull()
    expect(describeSilentRecording({ consecutiveSilentChunks: 0, uploadedChunks: 0 })).toBeNull()
  })
})
