import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { confirmRunStepSchema } from '@/lib/automations/schema'
import { requireUser } from '@/lib/automations/api'
import { confirmAutomationRunStep } from '@/lib/automations/confirm'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; runId: string }> },
) {
  const { id, runId } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = confirmRunStepSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const result = await confirmAutomationRunStep(supabase as never, user.id, {
    runId,
    automationId: id,
    action: parsed.data.action,
    note: parsed.data.note,
    requestUrl: request.url,
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result.data)
}
