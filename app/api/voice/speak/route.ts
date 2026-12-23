import { NextResponse } from 'next/server'
import { z } from 'zod'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { getElevenLabsConfig, sanitizeSpeechText } from '@/lib/voice/tts'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js'

export const dynamic = 'force-dynamic'

const speakSchema = z.object({
  companion: z.literal(true).optional(),
  text: z.string().min(1, 'text is required').max(6000),
})

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const aiDenied = await aiPermissionGate(auth.user.id)
  if (aiDenied) return aiDenied

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = speakSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const text = sanitizeSpeechText(parsed.data.text)
  if (!text) {
    return NextResponse.json({ error: 'text is required' }, { status: 400 })
  }

  if (parsed.data.companion && await resolveFreshBillingTier(auth.user.id) === 'free') {
    return NextResponse.json({ error: 'Paid plan required' }, { status: 403 })
  }
  // The companion has its own voice, independent of the chat assistant.
  const config = parsed.data.companion ? getElevenLabsConfig({
    ...process.env, ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_COMPANION_VOICE_ID || 'BHr135B5EUBtaWheVj8S',
  }) : getElevenLabsConfig()
  if (!config) {
    return NextResponse.json({
      error: 'ElevenLabs voice is not configured.',
      code: 'voice_not_configured',
    }, { status: 503 })
  }

  try {
    const client = new ElevenLabsClient({ apiKey: config.apiKey })

    const audio = await client.textToSpeech.convert(config.voiceId, {
      text,
      modelId: config.modelId ?? 'eleven_multilingual_v2',
      outputFormat: (config.outputFormat as any) ?? 'mp3_44100_128',
    })

    return new Response(audio, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    })
  } catch (error: any) {
    const status = error?.statusCode ?? error?.status ?? 500
    const message = error?.message ?? 'ElevenLabs request failed.'
    console.error(`[voice/speak] ElevenLabs error (${status}):`, message)

    if (status === 402 || status === 429) {
      return NextResponse.json({
        error: status === 402
          ? 'ElevenLabs quota exhausted. Falling back to browser voice.'
          : 'ElevenLabs rate limited. Falling back to browser voice.',
        code: 'quota_exhausted',
        upstream_status: status,
      }, { status: 502 })
    }

    return NextResponse.json({
      error: message,
      upstream_status: status,
    }, { status: 502 })
  }
}
