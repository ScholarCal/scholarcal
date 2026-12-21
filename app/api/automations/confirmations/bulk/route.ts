import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/automations/api'
import { confirmAutomationRunStep } from '@/lib/automations/confirm'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  risk_level: z.enum(['LOW', 'HIGH']),
  limit: z.coerce.number().int().min(1).max(25).optional().default(25),
  confirm_text: z.string().min(1),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const expected = `APPROVE_ALL_${parsed.data.risk_level}`
  if (parsed.data.confirm_text !== expected) {
    return NextResponse.json({
      error: `Guardrail failed. confirm_text must equal ${expected}`,
    }, { status: 400 })
  }

  const { data: steps, error: stepsError } = await supabase
    .from('automation_run_steps')
    .select('id, run_id, risk_level, created_at')
    .eq('user_id', user.id)
    .eq('status', 'awaiting_confirmation')
    .eq('risk_level', parsed.data.risk_level)
    .order('created_at', { ascending: true })
    .limit(parsed.data.limit)

  if (stepsError) return NextResponse.json({ error: stepsError.message }, { status: 500 })

  const targets = steps ?? []
  if (targets.length === 0) {
    return NextResponse.json({
      success: true,
      requested: parsed.data.limit,
      matched: 0,
      approved: 0,
      failed: 0,
      results: [],
    })
  }

  const results: Array<{ step_id: string; run_id: string; ok: boolean; error?: string }> = []

  for (const step of targets) {
    const result = await confirmAutomationRunStep(supabase as never, user.id, {
      runId: step.run_id,
      stepId: step.id,
      action: 'approve',
      note: `Bulk approve ${parsed.data.risk_level}`,
    })

    if (result.ok) {
      results.push({ step_id: step.id, run_id: step.run_id, ok: true })
      continue
    }

    results.push({
      step_id: step.id,
      run_id: step.run_id,
      ok: false,
      error: result.error,
    })
  }

  const approved = results.filter((r) => r.ok).length
  const failed = results.length - approved

  return NextResponse.json({
    success: failed === 0,
    requested: parsed.data.limit,
    matched: targets.length,
    approved,
    failed,
    results,
  }, { status: failed > 0 ? 207 : 200 })
}
