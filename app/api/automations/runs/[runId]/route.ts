import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/automations/api'

export const dynamic = 'force-dynamic'

export async function GET(_: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const { data: run, error: runError } = await supabase
    .from('automation_runs')
    .select('id, status, error, created_at, completed_at')
    .eq('id', runId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (runError) return NextResponse.json({ error: runError.message }, { status: 500 })
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 })

  const { data: steps, error: stepsError } = await supabase
    .from('automation_run_steps')
    .select('id, step_order, contract_type, status, result, error')
    .eq('run_id', runId)
    .eq('user_id', user.id)
    .order('step_order', { ascending: true })

  if (stepsError) return NextResponse.json({ error: stepsError.message }, { status: 500 })

  const summary = (steps ?? []).reduce(
    (acc, step) => {
      if (step.status === 'completed') acc.completed_steps += 1
      const result = (step.result ?? {}) as Record<string, unknown>
      const asNum = (key: string) => {
        const raw = result[key]
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
      }
      acc.affected += asNum('affected')
      acc.archived += asNum('archived')
      acc.marked_read += asNum('marked_read')
      acc.trashed += asNum('trashed')
      return acc
    },
    {
      total_steps: steps?.length ?? 0,
      completed_steps: 0,
      affected: 0,
      archived: 0,
      marked_read: 0,
      trashed: 0,
    },
  )

  return NextResponse.json({
    run,
    steps: steps ?? [],
    summary,
  })
}
