import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAutomationSchema } from '@/lib/automations/schema'
import { getUserTier, insertAudit, requireUser } from '@/lib/automations/api'
import { requiredConfirmation, validateStepsForTier } from '@/lib/automations/policy'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const { data, error } = await supabase
    .from('automations')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ automations: data ?? [] })
}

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

  const parsed = createAutomationSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const tier = await getUserTier(supabase, user.id)
  const normalizedSteps = parsed.data.workflow_spec.steps.map((s) => ({
    ...s,
    confirm: s.confirm ?? requiredConfirmation(s.risk),
  }))

  const policy = validateStepsForTier(normalizedSteps, tier)

  const state = policy.valid ? 'validated' : 'draft'

  const { data, error } = await supabase
    .from('automations')
    .insert({
      user_id: user.id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      source: parsed.data.source,
      trigger_type: parsed.data.trigger_type,
      trigger_config: parsed.data.trigger_config,
      workflow_spec: { steps: normalizedSteps },
      risk_summary: {
        highest_risk: normalizedSteps.reduce((acc, step) => {
          const order = { LOW: 0, MED: 1, HIGH: 2, IRREVERSIBLE: 3 }
          return order[step.risk] > order[acc as keyof typeof order] ? step.risk : acc
        }, 'LOW'),
        step_count: normalizedSteps.length,
      },
      validation_errors: policy.errors,
      state,
    })
    .select('*')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Failed to create automation' }, { status: 500 })
  }

  await insertAudit(supabase, user.id, 'automation', data.id, 'AUTOMATION_CREATED', {
    source: 'api/automations POST',
    tier,
    policy_valid: policy.valid,
    errors: policy.errors,
  })

  return NextResponse.json({ automation: data, policy }, { status: 201 })
}
