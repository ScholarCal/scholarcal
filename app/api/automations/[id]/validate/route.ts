import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { validateAutomationSchema, type AutomationStep } from '@/lib/automations/schema'
import { getUserTier, insertAudit, requireUser } from '@/lib/automations/api'
import { requiredConfirmation, validateStepsForTier } from '@/lib/automations/policy'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let raw: unknown = {}
  try {
    raw = await request.json()
  } catch {
    // optional body
  }

  const parsed = validateAutomationSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { data: automation, error } = await supabase
    .from('automations')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !automation) return NextResponse.json({ error: 'Automation not found' }, { status: 404 })

  const steps = (((automation.workflow_spec as { steps?: AutomationStep[] } | null)?.steps) ?? []).map((step) => ({
    ...step,
    confirm: step.confirm ?? requiredConfirmation(step.risk),
  }))

  const tier = await getUserTier(supabase, user.id)
  const policy = validateStepsForTier(steps, tier)

  const nextState = policy.valid ? 'validated' : automation.state

  const { data: updated, error: updateError } = await supabase
    .from('automations')
    .update({
      workflow_spec: { steps },
      validation_errors: policy.errors,
      state: nextState,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .single()

  if (updateError || !updated) {
    return NextResponse.json({ error: updateError?.message ?? 'Validation update failed' }, { status: 500 })
  }

  await insertAudit(supabase, user.id, 'automation', id, 'AUTOMATION_VALIDATED', {
    source: 'api/automations/:id/validate POST',
    valid: policy.valid,
    errors: policy.errors,
    strict: parsed.data.strict,
  })

  return NextResponse.json({ automation: updated, policy })
}
