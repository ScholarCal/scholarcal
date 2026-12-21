import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { NegotiationEngine, type NegotiationRequest } from '@/lib/agent/negotiator'
import { z } from 'zod'

const delegateSchema = z.object({
  title: z.string().min(1),
  participants: z.array(z.object({ email: z.string().email() })).min(1),
  durationMinutes: z.number().int().min(5).max(480),
  timeframeStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeframeEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  urgency: z.enum(['low', 'normal', 'high']).default('normal'),
  conferencing: z.enum(['meet', 'teams']).optional(),
  message: z.string().optional(),
})

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const parsed = delegateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request', details: parsed.error.flatten() }, { status: 400 })
    }

    const { title, participants, durationMinutes, timeframeStart, timeframeEnd, urgency, conferencing, message } = parsed.data

    // Build preferred dates array from timeframe
    const preferredDates: string[] = []
    const current = new Date(timeframeStart + 'T00:00:00')
    const end = new Date(timeframeEnd + 'T00:00:00')
    while (current <= end) {
      preferredDates.push(current.toISOString().slice(0, 10))
      current.setDate(current.getDate() + 1)
    }

    const negotiationRequest: NegotiationRequest = {
      title,
      durationMinutes,
      preferredDates,
      conferencing,
      urgency,
      message,
    }

    // Initiate negotiation for each participant
    const negotiationEngine = new NegotiationEngine(supabase)
    const results = await Promise.all(
      participants.map(p =>
        negotiationEngine.initiateMeetingNegotiation(user.id, p.email, negotiationRequest)
      )
    )

    return NextResponse.json({ results })
  } catch (err) {
    console.error('[agent/delegate] error:', err)
    return NextResponse.json(
      { error: 'Failed to delegate booking' },
      { status: 500 }
    )
  }
}
