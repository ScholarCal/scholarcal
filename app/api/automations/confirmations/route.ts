import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/automations/api'

export const dynamic = 'force-dynamic'

type RunRow = {
  id: string
  automation_id: string
  created_at: string | null
}

type AutomationRow = {
  id: string
  name: string
  description: string | null
}

const querySchema = z.object({
  view: z.enum(['count', 'list']).optional().default('list'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  risk: z.enum(['LOW', 'MED', 'HIGH', 'IRREVERSIBLE']).optional(),
})

export async function GET(request: Request) {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const url = new URL(request.url)
  const parsed = querySchema.safeParse({
    view: url.searchParams.get('view') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
    risk: url.searchParams.get('risk') ?? undefined,
  })

  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  let baseQuery = supabase
    .from('automation_run_steps')
    .select('*', { count: 'exact' })
    .eq('user_id', user.id)
    .eq('status', 'awaiting_confirmation')

  if (parsed.data.risk) {
    baseQuery = baseQuery.eq('risk_level', parsed.data.risk)
  }

  if (parsed.data.view === 'count') {
    const { count, error } = await baseQuery.limit(1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ count: count ?? 0 })
  }

  const { data: steps, error: stepsError, count } = await baseQuery
    .order('created_at', { ascending: true })
    .limit(parsed.data.limit)

  if (stepsError) return NextResponse.json({ error: stepsError.message }, { status: 500 })

  const runIds = Array.from(new Set((steps ?? []).map((s) => s.run_id)))

  let runs: RunRow[] = []
  if (runIds.length > 0) {
    const { data, error } = await supabase
      .from('automation_runs')
      .select('id, automation_id, created_at')
      .eq('user_id', user.id)
      .in('id', runIds)

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    runs = (data ?? []) as RunRow[]
  }

  const automationIds = Array.from(new Set(runs.map((r) => r.automation_id))).filter(Boolean)

  let automations: AutomationRow[] = []
  if (automationIds.length > 0) {
    const { data, error } = await supabase
      .from('automations')
      .select('id, name, description')
      .eq('user_id', user.id)
      .in('id', automationIds)

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    automations = (data ?? []) as AutomationRow[]
  }

  const runsById = new Map(runs.map((r) => [r.id, r]))
  const automationsById = new Map(automations.map((a) => [a.id, a]))

  const items = (steps ?? []).map((step) => {
    const run = runsById.get(step.run_id)
    const automation = run ? automationsById.get(run.automation_id) : null

    return {
      step_id: step.id,
      run_id: step.run_id,
      automation_id: run?.automation_id ?? null,
      automation_name: automation?.name ?? 'Automation',
      automation_description: automation?.description ?? null,
      step_order: step.step_order,
      contract_type: step.contract_type,
      risk_level: step.risk_level,
      payload: step.payload,
      created_at: step.created_at,
      run_created_at: run?.created_at ?? null,
    }
  })

  return NextResponse.json({
    count: count ?? items.length,
    items,
  })
}
