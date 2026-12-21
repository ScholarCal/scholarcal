import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyExecutionSignature } from '@/lib/automations/n8n'
import { executeAllowedContract, ScopeMissingError } from '@/lib/automations/contractExecutor'
import { InboxBetaError } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service role is not configured')
  return createClient(url, key)
}

function hasServiceRoleAuth(request: Request): boolean {
  const authHeader = request.headers.get('Authorization')
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  return Boolean(serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`)
}

export async function POST(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params
  const rawBody = await request.text()
  const signature = request.headers.get('x-smartcalendar-signature')
  const serviceRoleCall = hasServiceRoleAuth(request)

  if (!serviceRoleCall && !verifyExecutionSignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { user_id?: string } = {}
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!body.user_id) return NextResponse.json({ error: 'Missing user_id' }, { status: 400 })

  const supabase = getServiceSupabase()

  const { data: run, error: runError } = await supabase
    .from('automation_runs')
    .select('*')
    .eq('id', runId)
    .eq('user_id', body.user_id)
    .single()

  if (runError || !run) return NextResponse.json({ error: 'Run not found' }, { status: 404 })
  if (run.contract_expires_at && Date.parse(run.contract_expires_at) <= Date.now()) {
    await supabase
      .from('automation_runs')
      .update({ status: 'failed', error: 'Contract TTL expired', completed_at: new Date().toISOString() })
      .eq('id', runId)
      .eq('user_id', body.user_id)
    return NextResponse.json({ error: 'Contract TTL expired' }, { status: 410 })
  }

  const { data: steps, error: stepsError } = await supabase
    .from('automation_run_steps')
    .select('*')
    .eq('run_id', runId)
    .eq('user_id', body.user_id)
    .order('step_order', { ascending: true })

  if (stepsError) return NextResponse.json({ error: stepsError.message }, { status: 500 })

  if (!steps || steps.length === 0) {
    return NextResponse.json({ error: 'No run steps found' }, { status: 404 })
  }

  const stepsById = new Map((steps ?? []).map((s) => [s.id as string, s]))
  const isDependencySatisfied = (step: Record<string, unknown>) => {
    const deps = ((step.depends_on_step_ids as string[] | null) ?? [])
    if (deps.length === 0) return true
    return deps.every((id) => {
      const dep = stepsById.get(id) as { status?: string } | undefined
      return dep?.status === 'completed' || dep?.status === 'skipped'
    })
  }

  let executed = 0
  const ordered = [...(steps ?? [])].sort((a, b) => (a.step_order as number) - (b.step_order as number))

  console.log(`[dispatch] ▶ run=${runId} user=${body.user_id} steps=${ordered.length}`)

  for (const step of ordered) {
    if (step.status === 'completed' || step.status === 'skipped') {
      console.log(`[dispatch]   step ${step.step_order} ${step.contract_type} — already ${step.status}, skipping`)
      continue
    }

    if (step.step_expires_at && Date.parse(step.step_expires_at as string) <= Date.now()) {
      await supabase
        .from('automation_run_steps')
        .update({ status: 'failed', error: 'Step TTL expired', completed_at: new Date().toISOString() })
        .eq('id', step.id)
        .eq('user_id', body.user_id)

      await supabase
        .from('automation_runs')
        .update({ status: 'failed', error: `Step ${step.step_order} TTL expired`, completed_at: new Date().toISOString() })
        .eq('id', runId)
        .eq('user_id', body.user_id)
      return NextResponse.json({ error: 'Step TTL expired', executed }, { status: 410 })
    }

    if (!isDependencySatisfied(step as Record<string, unknown>)) continue

    if (step.status === 'awaiting_confirmation') {
      await supabase
        .from('automation_runs')
        .update({ status: 'awaiting_confirmation' })
        .eq('id', runId)
        .eq('user_id', body.user_id)

      return NextResponse.json({ success: true, status: 'awaiting_confirmation', executed })
    }

    if (step.status === 'pending' && step.requires_confirmation === true) {
      await supabase
        .from('automation_run_steps')
        .update({ status: 'awaiting_confirmation' })
        .eq('id', step.id)
        .eq('user_id', body.user_id)
      stepsById.set(step.id as string, { ...step, status: 'awaiting_confirmation' })
      await supabase
        .from('automation_runs')
        .update({ status: 'awaiting_confirmation' })
        .eq('id', runId)
        .eq('user_id', body.user_id)
      return NextResponse.json({ success: true, status: 'awaiting_confirmation', executed })
    }

    console.log(`[dispatch]   step ${step.step_order} ${step.contract_type} — executing...`)
    console.log(`[dispatch]     payload: ${JSON.stringify(step.payload ?? {}).slice(0, 300)}`)
    const stepStartMs = Date.now()

    await supabase
      .from('automation_run_steps')
      .update({ status: 'running' })
      .eq('id', step.id)
      .eq('user_id', body.user_id)

    try {
      const idempotencyKey = String(step.step_idempotency_key ?? `${runId}:${step.id}`)
      const result = await executeAllowedContract(
        supabase as never,
        step.contract_type,
        body.user_id,
        (step.payload ?? {}) as Record<string, unknown>,
        idempotencyKey,
      )

      const elapsedMs = Date.now() - stepStartMs
      console.log(`[dispatch]   step ${step.step_order} ${step.contract_type} — ✓ completed in ${elapsedMs}ms`)
      console.log(`[dispatch]     result: ${JSON.stringify(result).slice(0, 500)}`)

      await supabase
        .from('automation_run_steps')
        .update({ status: 'completed', result, completed_at: new Date().toISOString() })
        .eq('id', step.id)
        .eq('user_id', body.user_id)
      stepsById.set(step.id as string, { ...step, status: 'completed' })

      await supabase.from('audit_events').insert({
        user_id: body.user_id,
        entity_type: 'automation_run_step',
        entity_id: step.id,
        event_type: 'AUTOMATION_STEP_EXECUTED',
        actor_type: 'system',
        actor_id: 'n8n',
        payload: { contract: step.contract_type, result },
      })

      executed += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Execution failed'
      const upgradeUrl = err instanceof ScopeMissingError ? err.upgradeUrl : undefined
      const elapsedMs = Date.now() - stepStartMs
      console.error(`[dispatch]   step ${step.step_order} ${step.contract_type} — ✗ failed in ${elapsedMs}ms: ${message}`)

      await supabase
        .from('automation_run_steps')
        .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
        .eq('id', step.id)
        .eq('user_id', body.user_id)

      await supabase
        .from('automation_runs')
        .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
        .eq('id', runId)
        .eq('user_id', body.user_id)

      const failureStatus = err instanceof InboxBetaError ? 403 : 500
      return NextResponse.json({
        error: message,
        executed,
        ...(upgradeUrl ? { upgrade_url: upgradeUrl } : {}),
        ...(err instanceof InboxBetaError ? { code: err.code } : {}),
      }, { status: failureStatus })
    }
  }

  const { data: remaining } = await supabase
    .from('automation_run_steps')
    .select('id, status')
    .eq('run_id', runId)
    .eq('user_id', body.user_id)
    .in('status', ['pending', 'running', 'awaiting_confirmation'])

  if (!remaining || remaining.length === 0) {
    console.log(`[dispatch] ✓ run=${runId} completed. ${executed} steps executed.`)
    await supabase
      .from('automation_runs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', runId)
      .eq('user_id', body.user_id)
    return NextResponse.json({ success: true, status: 'completed', executed })
  }
  console.log(`[dispatch] ⏳ run=${runId} paused. ${executed} executed, ${remaining.length} remaining.`)

  await supabase
    .from('automation_runs')
    .update({ status: 'running' })
    .eq('id', runId)
    .eq('user_id', body.user_id)

  return NextResponse.json({ success: true, status: 'running', executed, remaining: remaining.length })
}
