import { MeetingError } from './errors'
import { isPromptEcho } from './promptEcho'
import { getOpenAITranscriptionConfig } from '@/lib/voice/stt'

const WHISPER_URL = 'https://api.openai.com/v1/audio/transcriptions'
// Four bounded attempts plus the 2s/4s/8s retry delays remain below the
// durable audio job's 15-minute lease. A live claim therefore cannot expire
// while its owner still has an unbounded provider request in flight.
export const TRANSCRIPTION_ATTEMPT_TIMEOUT_MS = 120_000

/**
 * Transcribe audio using OpenAI Whisper API.
 * Throws MeetingError with structured codes when transcription fails.
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  filename: string,
): Promise<string> {
  const config = getOpenAITranscriptionConfig()
  if (!config) {
    throw new MeetingError('TRANSCRIBE_MISSING_API_KEY', 'OPENAI_API_KEY is not set')
  }

  // Whisper rejects very short audio files with 400. Guard early to avoid
  // wasting an API call and to surface a clearer error message.
  const MIN_AUDIO_BYTES = 1000
  if (audioBuffer.length < MIN_AUDIO_BYTES) {
    throw new MeetingError('TRANSCRIBE_AUDIO_TOO_SHORT', `Audio chunk too small (${audioBuffer.length} bytes), skipping transcription`)
  }

  const mimeType = filename.endsWith('.ogg')
    ? 'audio/ogg'
    : filename.endsWith('.m4a') || filename.endsWith('.mp4')
      ? 'audio/mp4'
      : filename.endsWith('.mp3')
        ? 'audio/mpeg'
        : 'audio/webm'

  const file = new File([new Uint8Array(audioBuffer)], filename, { type: mimeType })

  const form = new FormData()
  form.set('file', file)
  form.set('model', config.model)
  form.set('language', config.language || 'en')
  form.set('temperature', '0')
  // An initial prompt steers Whisper away from hallucinating on silent/noisy
  // audio. Common hallucinations: "1st, 2nd, 3rd...", "Slide X.Xmm",
  // repetitive Chinese characters, "Q&A" repeated, "Silence."
  const initialPrompt = config.prompt
    || 'This is a meeting recording or lecture. Transcribe the spoken words accurately. If there is silence or no speech, return nothing.'
  form.set('prompt', initialPrompt)

  const MAX_RETRIES = 3
  let res: Response | undefined
  let lastError: Error | undefined

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      res = await fetch(WHISPER_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(TRANSCRIPTION_ATTEMPT_TIMEOUT_MS),
      })

      // Retry on rate-limit (429) or transient server errors (500-503)
      if (res.status === 429 || (res.status >= 500 && res.status <= 503)) {
        if (attempt < MAX_RETRIES) {
          const retryAfter = res.headers.get('Retry-After')
          const delayMs = retryAfter
            ? Math.min(parseInt(retryAfter, 10) * 1000, 30_000)
            : Math.min(2000 * Math.pow(2, attempt), 16_000) // 2s, 4s, 8s
          console.warn(`[transcribe] ${res.status} on attempt ${attempt + 1}, retrying in ${delayMs}ms`)
          await new Promise((r) => setTimeout(r, delayMs))
          continue
        }
      }

      break // success or non-retryable error
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
      if (attempt < MAX_RETRIES) {
        const delayMs = 2000 * Math.pow(2, attempt)
        console.warn(`[transcribe] network error on attempt ${attempt + 1}, retrying in ${delayMs}ms`)
        await new Promise((r) => setTimeout(r, delayMs))
        continue
      }
    }
  }

  if (!res) {
    throw new MeetingError('TRANSCRIBE_NETWORK_ERROR', 'Whisper API network error after retries', {
      cause: lastError?.message ?? 'unknown',
    })
  }

  if (!res.ok) {
    const errorBody = await res.text().catch(() => '')
    throw new MeetingError('TRANSCRIBE_API_ERROR', `Whisper API returned ${res.status}: ${errorBody || res.statusText}`, {
      status: res.status,
      statusText: res.statusText,
      body: errorBody,
    })
  }

  const json = (await res.json().catch((err: unknown) => {
    throw new MeetingError('TRANSCRIBE_RESPONSE_PARSE_ERROR', 'Failed to parse Whisper response JSON', {
      cause: err instanceof Error ? err.message : String(err),
    })
  })) as { text?: string } | null

  const text = json?.text?.trim() ?? ''
  if (!text) {
    throw new MeetingError('TRANSCRIBE_EMPTY_RESULT', 'Whisper returned empty transcript')
  }

  // Whisper sometimes answers near-silence with the prompt itself. That is not
  // a hallucination the scorer can catch — it is fluent, varied English and
  // scores clean — so it is compared against the instruction that produced it.
  if (isPromptEcho(text, initialPrompt)) {
    throw new MeetingError('TRANSCRIBE_EMPTY_RESULT', 'Whisper echoed the initial prompt (rejected)')
  }

  // Detect and reject common Whisper hallucinations
  const hallucinationResult = detectHallucination(text)
  // Always log scores so we can tune the detector
  console.log('[transcribe] hallucination check:', {
    rejected: hallucinationResult.rejected,
    score: hallucinationResult.score,
    tier: hallucinationResult.tier,
    transcriptLength: text.length,
    signals: hallucinationResult.signals,
  })
  if (hallucinationResult.rejected) {
    throw new MeetingError('TRANSCRIBE_EMPTY_RESULT', 'Whisper returned hallucinated transcript (rejected)')
  }

  return text
}

// ---------------------------------------------------------------------------
// Hallucination detection — two-tier approach
// ---------------------------------------------------------------------------

type SignalMap = Record<string, number>
type HallucinationResult = { rejected: boolean; score: number; tier: 'empty' | 'obvious' | 'scoring' | 'pass'; signals?: SignalMap }

/** Internal diagnostic version — returns score + tier for logging */
function detectHallucination(text: string): HallucinationResult {
  const trimmed = text.trim()
  if (trimmed.length === 0) return { rejected: true, score: 1, tier: 'empty' }
  if (isObviousHallucination(trimmed)) return { rejected: true, score: 1, tier: 'obvious' }
  const { score, signals } = computeHallucinationScore(trimmed)
  if (score >= 0.65) return { rejected: true, score, tier: 'scoring', signals }
  return { rejected: false, score, tier: 'pass', signals }
}

/**
 * Detect common Whisper hallucination patterns that occur on
 * silent, noisy, or low-quality audio.
 *
 * Tier 1: fast full-string checks for obvious patterns.
 * Tier 2: scoring-based detection where multiple weak signals combine.
 */
export function isHallucinatedTranscript(text: string): boolean {
  return detectHallucination(text).rejected
}

/** Tier 1 — high-confidence full-match patterns */
function isObviousHallucination(text: string): boolean {
  // Very short filler that Whisper emits on silence
  if (/^(thanks?\s+for\s+watching|thank\s+you\.?|you\.?|\.+|silence\.?|-+)$/i.test(text)) return true

  // Whisper echoing its own prompt or known third-party watermarks
  if (/transcribe the spoken words accurately/i.test(text) && text.length < 60) return true
  if (/transcribed by https?:\/\//i.test(text) && text.length < 80) return true

  // Pure ordinal sequences
  if (/^(\d+(?:st|nd|rd|th)[.\s,]+){3,}$/i.test(text)) return true

  // Pure Q&A repetition
  if (/^(Q\s*&\s*A[\s.]*){3,}$/i.test(text)) return true

  // Pure silence repetition
  if (/^(Silence[.\s]*){2,}$/i.test(text)) return true

  // Pure slide measurements
  if (/^(Slide\s+\d+[\d.]*\s*mm[\s.]*){3,}$/i.test(text)) return true

  return false
}

/** Tier 2 — weighted signal accumulation for mixed hallucinations */
function computeHallucinationScore(text: string): { score: number; signals: SignalMap } {
  const signals: SignalMap = {
    ordinal: ordinalDensity(text),
    cjk: cjkDensity(text),
    slide: slideMeasurementDensity(text),
    recipe: recipeDensity(text),
    phrase: phraseRepetitionScore(text),
    word: wordRepetitionScore(text),
    lexDiv: lowLexicalDiversity(text),
    filler: silenceFillerDensity(text),
  }
  const values = Object.values(signals)

  const maxSignal = Math.max(...values)
  // Combine weak signals: each signal > 0.1 contributes its value
  const activeSignals = values.filter((s) => s >= 0.1)
  const combinedWeak = activeSignals.reduce((sum, s) => sum + s * 0.5, 0)
  // Multi-signal bonus: 3+ distinct detectors firing is very suspicious
  const multiSignalBonus = activeSignals.length >= 3 ? 0.25 : 0

  const score = Math.min(1, Math.max(maxSignal, combinedWeak + multiSignalBonus))
  return { score, signals }
}

// --- Individual signal detectors (each returns 0–1) ---

function ordinalDensity(text: string): number {
  const segments = text.split(/[.!?]+/).filter((s) => s.trim().length > 0)
  if (segments.length < 3) return 0
  const ordinalSegments = segments.filter((s) => /^\s*\d+(?:st|nd|rd|th)\s*$/i.test(s))
  return ordinalSegments.length / segments.length
}

function cjkDensity(text: string): number {
  const stripped = text.replace(/\s/g, '')
  if (stripped.length === 0) return 0
  const cjk = (stripped.match(/[\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length
  if (cjk === 0) return 0
  return cjk / stripped.length
}

function slideMeasurementDensity(text: string): number {
  const matches = text.match(/slide\s+\d+[\d.]*\s*mm/gi) ?? []
  if (matches.length < 2) return 0
  const matchedLen = matches.join('').length
  const stripped = text.replace(/\s/g, '').length
  return stripped > 0 ? matchedLen / stripped : 0
}

function recipeDensity(text: string): number {
  const measurements = (text.match(
    /\d+\s*(?:cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|g|ml|liters?|pinch(?:es)?)\b/gi,
  ) ?? []).length
  const foods = (text.match(
    /\b(?:flour|sugar|butter|salt|pepper|eggs?|milk|cream|oil|garlic|onion|chicken|beef|rice|baking|vanilla|cinnamon|cocoa|almond|powder|dough|sauce|mixture|preheat|oven|stir|mix\b|bake|cook|simmer|boil)\b/gi,
  ) ?? []).length
  if (measurements < 2 || foods < 2) return 0
  const totalWords = text.split(/\s+/).length
  return Math.min(1, (measurements + foods) / totalWords)
}

function phraseRepetitionScore(text: string): number {
  const phrases = text
    .split(/[.!?]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 3)
  if (phrases.length < 3) return 0

  const freq: Record<string, number> = {}
  for (const p of phrases) freq[p] = (freq[p] ?? 0) + 1

  const maxFreq = Math.max(...Object.values(freq))
  if (maxFreq >= 3) return maxFreq / phrases.length

  // Near-duplicates: same first 5 words
  const prefixes = phrases.map((p) => p.split(/\s+/).slice(0, 5).join(' '))
  const prefixFreq: Record<string, number> = {}
  for (const p of prefixes) prefixFreq[p] = (prefixFreq[p] ?? 0) + 1
  const maxPrefixFreq = Math.max(...Object.values(prefixFreq))
  if (maxPrefixFreq >= 3) return (maxPrefixFreq / phrases.length) * 0.8

  return 0
}

function silenceFillerDensity(text: string): number {
  const segments = text.split(/[.!?]+/).filter((s) => s.trim().length > 0)
  if (segments.length < 2) return 0
  const fillerSegments = segments.filter((s) =>
    /^\s*(silence|quiet|no\s+speech|thank\s+you|thanks?\s+for\s+watching|you)\s*$/i.test(s),
  )
  return fillerSegments.length / segments.length
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'and', 'or', 'of',
  'to', 'in', 'for', 'it', 'that', 'this', 'with', 'on', 'at', 'by',
])

function wordRepetitionScore(text: string): number {
  const words = text.split(/\s+/).map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '')).filter((w) => w.length > 0)
  if (words.length < 8) return 0

  const freq: Record<string, number> = {}
  for (const w of words) freq[w] = (freq[w] ?? 0) + 1

  const contentEntries = Object.entries(freq).filter(([w]) => !STOP_WORDS.has(w))
  if (contentEntries.length === 0) return 0

  const maxFreq = Math.max(...contentEntries.map(([, c]) => c))
  const ratio = maxFreq / words.length
  return ratio > 0.4 ? ratio : 0
}

function lowLexicalDiversity(text: string): number {
  const words = text.split(/\s+/).map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '')).filter((w) => w.length > 0)
  if (words.length < 20) return 0

  const ratio = new Set(words).size / words.length
  // Normal conversational speech typically has diversity > 0.35.
  // Only flag extremely repetitive text.
  if (ratio < 0.12) return 0.9
  if (ratio < 0.18) return 0.4
  return 0
}
