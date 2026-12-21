import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { NegotiationEngine } from '@/lib/agent/negotiator'

export const dynamic = 'force-dynamic'

/**
 * POST /api/agent/negotiate — initiate a meeting negotiation
 * Body: { targetEmail, title, durationMinutes, preferredDates?, preferredTimeOfDay?, location?, conferencing?, urgency?, message? }
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => ({}))

  if (!body.targetEmail || !body.title) {
    return NextResponse.json({ error: 'targetEmail and title are required' }, { status: 400 })
  }

  const result = await new NegotiationEngine(supabase).initiateMeetingNegotiation(user.id, body.targetEmail, {
    title: body.title,
    durationMinutes: body.durationMinutes ?? 30,
    preferredDates: body.preferredDates,
    exactTime: body.exactTime,
    preferredTimeOfDay: body.preferredTimeOfDay,
    location: body.location,
    conferencing: body.conferencing,
    urgency: body.urgency,
    message: body.message,
  })

  return NextResponse.json(result)
}

/**
 * PATCH /api/agent/negotiate — respond to a negotiation message
 * Body: { messageId, decision: 'accept' | 'decline' | 'counter', counterTimes?: [] }
 */
export async function PATCH(request: NextRequest) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => ({}))

  if (!body.messageId || !body.decision) {
    return NextResponse.json({ error: 'messageId and decision are required' }, { status: 400 })
  }

  const result = await new NegotiationEngine(supabase).handleUserDecision(
    user.id,
    body.messageId,
    body.decision,
    body.counterTimes,
    body.acceptedTime
  )

  return NextResponse.json(result)
}
