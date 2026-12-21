import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { executeContractSchema } from '@/lib/automations/schema'
import { verifyExecutionSignature } from '@/lib/automations/n8n'
import { executeAllowedContract } from '@/lib/automations/contractExecutor'
import { InboxBetaError, INBOX_BETA_CODE } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service role is not configured')
  return createClient(url, key)
}

export async function POST(request: Request, { params }: { params: Promise<{ contract: string }> }) {
  const { contract } = await params
  const rawBody = await request.text()
  const signature = request.headers.get('x-smartcalendar-signature')

  if (!verifyExecutionSignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = executeContractSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  if (parsed.data.contract !== contract) {
    return NextResponse.json({ error: 'Contract mismatch' }, { status: 400 })
  }

  const supabase = getServiceSupabase()

  const { data: step, error: stepError } = await supabase
    .from('automation_run_steps')
    .select('*')
    .eq('id', parsed.data.step_id)
    .eq('run_id', parsed.data.run_id)
    .eq('user_id', parsed.data.user_id)
    .single()

  if (stepError || !step) {
    return NextResponse.json({ error: 'Run step not found' }, { status: 404 })
  }

  if (step.status === 'awaiting_confirmation' || (step.status === 'pending' && step.requires_confirmation === true)) {
    return NextResponse.json({ error: 'Step requires confirmation' }, { status: 409 })
  }

  const deps = (step.depends_on_step_ids as string[] | null) ?? []
  if (deps.length > 0) {
    const { data: depRows, error: depError } = await supabase
      .from('automation_run_steps')
      .select('id, status')
      .eq('run_id', parsed.data.run_id)
      .eq('user_id', parsed.data.user_id)
      .in('id', deps)

    if (depError) {
      return NextResponse.json({ error: depError.message }, { status: 500 })
    }

    const ready = (depRows ?? []).every((d) => d.status === 'completed' || d.status === 'skipped')
    if (!ready) {
      return NextResponse.json({ error: 'Step dependencies are not satisfied' }, { status: 409 })
    }
  }

  await supabase
    .from('automation_run_steps')
    .update({ status: 'running' })
    .eq('id', step.id)
    .eq('user_id', parsed.data.user_id)

  try {
    const result = await executeAllowedContract(
      supabase as never,
      contract,
      parsed.data.user_id,
      parsed.data.payload,
      parsed.data.idempotency_key,
    )

    await supabase
      .from('automation_run_steps')
      .update({ status: 'completed', result, completed_at: new Date().toISOString() })
      .eq('id', step.id)
      .eq('user_id', parsed.data.user_id)

    const { data: pendingSteps } = await supabase
      .from('automation_run_steps')
      .select('id')
      .eq('run_id', parsed.data.run_id)
      .eq('user_id', parsed.data.user_id)
      .in('status', ['pending', 'running', 'awaiting_confirmation'])
      .limit(1)

    if (!pendingSteps || pendingSteps.length === 0) {
      await supabase
        .from('automation_runs')
        .update({ status: 'completed', completed_at: new Date().toISOString() })
        .eq('id', parsed.data.run_id)
        .eq('user_id', parsed.data.user_id)
    }

    await supabase.from('audit_events').insert({
      user_id: parsed.data.user_id,
      entity_type: 'automation_run_step',
      entity_id: parsed.data.step_id,
      event_type: 'AUTOMATION_STEP_EXECUTED',
      actor_type: 'system',
      actor_id: 'n8n',
      payload: { contract, result },
    })

    return NextResponse.json({ success: true, result })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Execution failed'

    await supabase
      .from('automation_run_steps')
      .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
      .eq('id', step.id)
      .eq('user_id', parsed.data.user_id)

    await supabase
      .from('automation_runs')
      .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
      .eq('id', parsed.data.run_id)
      .eq('user_id', parsed.data.user_id)

    if (err instanceof InboxBetaError) {
      return NextResponse.json({ error: message, code: INBOX_BETA_CODE }, { status: 403 })
    }
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
