import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { pollMeetingsProviderBridge } from '@/lib/meetings/providerBridgePoller'

const pollSchema = z.object({
  limit: z.number().int().optional(),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    if (!isMeetingsV1Enabled()) {
      return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })
    }

    const body = await request.json().catch(() => ({}))
    const parsed = pollSchema.safeParse(body)
    const requestedLimit = parsed.success ? parsed.data.limit ?? 25 : 25
    const limit = Math.min(100, Math.max(1, requestedLimit))

    const db = await createClient()
    const data = await pollMeetingsProviderBridge({ db: db as any, limit })

    return NextResponse.json({ success: true, code: 'MEETING_PROVIDER_POLL_OK', data })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed provider polling'
    return NextResponse.json({ error: message, code: 'MEETING_PROVIDER_POLL_FAILED' }, { status: 500 })
  }
}
