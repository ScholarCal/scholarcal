/**
 * Rejecting a transcript that is really Whisper repeating its own prompt.
 *
 * Whisper takes an initial prompt to steer it away from hallucinating on quiet
 * audio. Given near-silence it sometimes returns that prompt instead: a user's
 * transcript read "This is a meeting recording or lecture. Transcribe the spoken
 * words accurately. If there is silence or no speech, return nothing." — the
 * instruction, verbatim, presented as something that was said in the room.
 *
 * The existing hallucination detector scores repetition and known junk phrases.
 * A prompt echo is neither: it is fluent, varied, plausible English, so it
 * scores clean. It has to be caught by comparing the answer to the question.
 *
 * The comparison is on normalised words rather than exact text because Whisper
 * paraphrases — it re-punctuates, drops a clause, changes case. Matching only an
 * exact string would catch the easy half and let the rest through.
 */

function normalizeWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * How much of the transcript is accounted for by the prompt's vocabulary.
 *
 * Deliberately measured against the transcript rather than the prompt: a real
 * transcript that happens to contain a few prompt words stays low because its
 * own content dominates, while a bare echo approaches 1 regardless of how much
 * of the prompt it reproduced.
 */
export function promptOverlapRatio(transcript: string, prompt: string): number {
  const transcriptWords = normalizeWords(transcript)
  if (transcriptWords.length === 0) return 0

  const promptWords = new Set(normalizeWords(prompt))
  if (promptWords.size === 0) return 0

  const shared = transcriptWords.filter((word) => promptWords.has(word)).length
  return shared / transcriptWords.length
}

/**
 * Above this share of prompt vocabulary, a transcript is the prompt.
 *
 * 0.8 rather than something stricter: the prompt is ordinary English, so a
 * genuine sentence about a meeting shares some of it. Real speech of any length
 * drifts well below this; a paraphrased echo does not.
 */
export const PROMPT_ECHO_OVERLAP_THRESHOLD = 0.8

/**
 * Long transcripts are exempt from the ratio test.
 *
 * An echo is bounded by the prompt's length. Something substantially longer is
 * real speech that happens to use common words, and must never be discarded —
 * losing a lecture to a false positive is far worse than letting one stray
 * sentence through.
 */
export const PROMPT_ECHO_MAX_WORDS = 60

export function isPromptEcho(transcript: string, prompt: string): boolean {
  const transcriptWords = normalizeWords(transcript)
  if (transcriptWords.length === 0) return false
  if (transcriptWords.length > PROMPT_ECHO_MAX_WORDS) return false

  return promptOverlapRatio(transcript, prompt) >= PROMPT_ECHO_OVERLAP_THRESHOLD
}
