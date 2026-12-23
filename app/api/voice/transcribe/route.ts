import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { normalizeVoiceTranscript } from '@/lib/voice/parser'
import {
  getOpenAITranscriptionConfig,
  sanitizeTranscriptionHint,
  validateAudioUploadSize,
} from '@/lib/voice/stt'

// PROTECTED SURFACE — do not change this without doing X.
// Invariant: falls back to the browser transcript when Whisper is
// unconfigured or fails, rather than losing the voice note entirely.
// Governing requirement(s): VOI-003, VOI-004 (docs/spec/voice-assistant.md).
// Regression tests: app/api/voice/transcribe/route.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

export const dynamic = 'force-dynamic'
const TRANSCRIPTION_TIMEOUT_MS = 45_000

function buildUploadFilename(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'voice-note.ogg'
  if (mimeType.includes('mp4') || mimeType.includes('mpeg')) return 'voice-note.m4a'
  return 'voice-note.webm'
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const aiDenied = await aiPermissionGate(auth.user.id)
  if (aiDenied) return aiDenied

  const formData = await request.formData().catch(() => null)
  if (!formData) {
    return NextResponse.json({ error: 'Invalid form data' }, { status: 400 })
  }

  const audio = formData.get('audio')
  const browserTranscript = sanitizeTranscriptionHint(String(formData.get('browser_transcript') ?? ''))

  if (!(audio instanceof File)) {
    return NextResponse.json({ error: 'audio file is required' }, { status: 400 })
  }

  if (!validateAudioUploadSize(audio.size)) {
    return NextResponse.json({ error: 'Audio upload is empty or exceeds the size limit.' }, { status: 400 })
  }

  const config = getOpenAITranscriptionConfig()
  if (!config) {
    if (browserTranscript) {
      const normalized = normalizeVoiceTranscript(browserTranscript).normalized
      return NextResponse.json({
        transcript: normalized,
        normalized,
        provider: 'browser_fallback',
        degraded: true,
      })
    }

    return NextResponse.json({
      error: 'Voice transcription is not configured.',
      code: 'transcription_not_configured',
    }, { status: 503 })
  }

  const upstreamForm = new FormData()
  const upload = new File([audio], audio.name || buildUploadFilename(audio.type), {
    type: audio.type || 'audio/webm',
  })

  upstreamForm.set('file', upload)
  upstreamForm.set('model', config.model)
  if (config.language) upstreamForm.set('language', config.language)

  const combinedPrompt = sanitizeTranscriptionHint(
    [config.prompt, browserTranscript].filter(Boolean).join(' ')
  )
  if (combinedPrompt) {
    upstreamForm.set('prompt', combinedPrompt)
  }

  let upstream: Response
  try {
    upstream = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: upstreamForm,
      signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    })
  } catch (error) {
    const timedOut = error instanceof Error
      && (error.name === 'TimeoutError' || error.name === 'AbortError')
    console.warn('[voice/transcribe] upstream unavailable', {
      category: timedOut ? 'timeout' : 'network',
    })
    if (browserTranscript) {
      const normalized = normalizeVoiceTranscript(browserTranscript).normalized
      return NextResponse.json({
        transcript: normalized,
        normalized,
        provider: 'browser_fallback',
        degraded: true,
      })
    }
    return NextResponse.json({
      error: timedOut
        ? 'Voice transcription timed out. Please retry; no request was sent.'
        : 'Voice transcription is temporarily unavailable. Please retry; no request was sent.',
      code: timedOut ? 'transcription_timeout' : 'transcription_network_error',
    }, { status: timedOut ? 504 : 502 })
  }

  if (!upstream.ok) {
    const details = await upstream.text().catch(() => '')
    console.error(`[voice/transcribe] OpenAI ${upstream.status}: ${details.slice(0, 500)}`)
    if (browserTranscript) {
      const normalized = normalizeVoiceTranscript(browserTranscript).normalized
      return NextResponse.json({
        transcript: normalized,
        normalized,
        provider: 'browser_fallback',
        degraded: true,
      })
    }

    return NextResponse.json({
      error: 'OpenAI transcription request failed.',
      code: 'transcription_upstream_rejected',
    }, { status: 502 })
  }

  const payload = await upstream.json().catch(() => ({})) as { text?: string }
  const transcript = payload.text?.trim() || browserTranscript

  if (!transcript) {
    return NextResponse.json({ error: 'Transcription returned no text.' }, { status: 502 })
  }

  const normalized = normalizeVoiceTranscript(transcript).normalized

  return NextResponse.json({
    transcript,
    normalized,
    provider: 'openai',
    degraded: false,
  })
}
