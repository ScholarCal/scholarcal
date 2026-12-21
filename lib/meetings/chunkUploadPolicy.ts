/**
 * Whether a recorded audio chunk is worth uploading.
 *
 * Silent chunks are skipped on purpose: Whisper hallucinates confident sentences
 * out of near-silence, and a 2-hour meeting with a quiet room would otherwise
 * cost 120 transcription calls to produce fiction. That part is right.
 *
 * What was wrong is that the rule had no floor. A recording on 2026-08-23 ran
 * 23 minutes, cycled 19 chunks, and skipped every one of them; the only chunk
 * that ever reached the server was the final 3.4-second flush, which Whisper
 * rejected as too short. The user watched an empty transcript the whole time and
 * found out it had failed at the end. A gate that can discard an entire
 * recording is not a cost optimisation, it is data loss.
 *
 * So the gate keeps its job and gains a floor: once enough consecutive chunks
 * have been dropped with nothing yet uploaded, one goes through regardless. If
 * the room really is silent, that costs a single call and the transcript comes
 * back empty — which is a true answer the pipeline already knows how to record.
 * If it is not silent, the recording is saved instead of lost.
 */

export type ChunkDecision =
  | { upload: true; reason: 'has_speech' | 'final_chunk' | 'silence_floor' | 'analyser_unproven' }
  | { upload: false; reason: 'silent' | 'empty' }

export type ChunkContext = {
  /** Bytes in this chunk. */
  byteSize: number
  /** True when any sample in the window crossed the speech threshold. */
  hadSpeech: boolean
  /** True for the flush triggered by the user stopping. */
  isFinal: boolean
  /** True when the level meter is running; without it, silence cannot be judged. */
  hasAnalyser: boolean
  /** Consecutive chunks skipped as silent, before this one. */
  consecutiveSilentChunks: number
  /** Chunks successfully uploaded so far in this recording. */
  uploadedChunks: number
  /**
   * Whether the level meter has crossed the speech threshold even once in this
   * session.
   *
   * This is the load-bearing one. A meter that has never registered any sound is
   * not reporting silence, it is reporting nothing, and the two are impossible to
   * tell apart from a single reading. Treating "never fired" as evidence of a
   * quiet room is what let a deaf meter throw away entire recordings.
   */
  analyserHasEverDetectedSpeech: boolean
}

/**
 * A chunk under this is a container header with no audio in it — not silence,
 * nothing at all. Uploading one wastes a call and returns TRANSCRIBE_AUDIO_TOO_SHORT.
 */
export const MIN_CHUNK_BYTES = 1000

/**
 * How many silent chunks may pass before one is sent anyway.
 *
 * Three, at a 60-second cycle: about three minutes of apparent silence before
 * the pipeline insists on finding out whether it is real. Long enough that a
 * genuinely quiet meeting is not paying for a call a minute, short enough that
 * a deaf level meter cannot swallow a lecture.
 */
export const SILENCE_FLOOR_CHUNKS = 3

export function decideChunkUpload(context: ChunkContext): ChunkDecision {
  if (context.byteSize < MIN_CHUNK_BYTES && !context.isFinal) {
    return { upload: false, reason: 'empty' }
  }

  // The last chunk always goes: it is what settles the session.
  if (context.isFinal) return { upload: true, reason: 'final_chunk' }

  // No level meter means no basis for calling anything silent. Upload rather
  // than discard on a measurement that was never taken.
  if (!context.hasAnalyser) return { upload: true, reason: 'has_speech' }

  if (context.hadSpeech) return { upload: true, reason: 'has_speech' }

  // The meter has never once registered sound in this session, so its claim of
  // silence carries no information. Only a meter that has proven it can detect
  // speech is allowed to veto an upload.
  //
  // An earlier version of this gate keyed on `uploadedChunks === 0` instead,
  // which left a hole: once the floor fired and one chunk happened to transcribe,
  // the counter moved off zero and a still-deaf meter regained its veto for the
  // rest of the recording.
  if (!context.analyserHasEverDetectedSpeech) {
    return { upload: true, reason: 'analyser_unproven' }
  }

  // The meter works and has gone quiet. Send one through occasionally anyway
  // while nothing has been captured, in case it stopped working mid-session.
  if (context.uploadedChunks === 0 && context.consecutiveSilentChunks >= SILENCE_FLOOR_CHUNKS) {
    return { upload: true, reason: 'silence_floor' }
  }

  return { upload: false, reason: 'silent' }
}

/** What to tell the user while a recording is producing nothing. */
export function describeSilentRecording(context: {
  consecutiveSilentChunks: number
  uploadedChunks: number
}): string | null {
  if (context.uploadedChunks > 0) return null
  if (context.consecutiveSilentChunks < SILENCE_FLOOR_CHUNKS) return null
  return 'No audio detected yet — check that the right microphone is selected and unmuted.'
}
