import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { runAutomationSchema, type AutomationStep } from '@/lib/automations/schema'
import { insertAudit, requireUser } from '@/lib/automations/api'
import { n8nConfigured, triggerN8nAutomationRun } from '@/lib/automations/n8n'
import { planRunSteps } from '@/lib/automations/runPlanner'
import { canUseGmailInbox, INBOX_CONTRACTS, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

class DispatchError extends Error {
  upgradeUrl?: string
  constructor(message: string, upgradeUrl?: string) {
    super(message)
    this.upgradeUrl = upgradeUrl
  }
}

async function triggerLocalDispatch(request: Request, runId: string, userId: string) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) {
    throw new DispatchError('SUPABASE_SERVICE_ROLE_KEY is not configured for local dispatch fallback')
  }

  const dispatchUrl = new URL(`/api/agent/runs/${runId}/dispatch`, request.url)
  const res = await fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ user_id: userId }),
  })

  if (!res.ok) {
    let errorMsg = `Local dispatch failed (${res.status})`
    let upgradeUrl: string | undefined
    try {
      const json = await res.json()
      errorMsg = json.error ?? errorMsg
      upgradeUrl = json.upgrade_url
    } catch { /* ignore parse failure */ }
    throw new DispatchError(errorMsg, upgradeUrl)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const parsed = runAutomationSchema.safeParse(body)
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
  if (automation.state !== 'active') return NextResponse.json({ error: 'Automation is not active' }, { status: 400 })

  if (parsed.data.idempotency_key) {
    const { data: existing } = await supabase
      .from('automation_runs')
      .select('*')
      .eq('user_id', user.id)
      .eq('idempotency_key', parsed.data.idempotency_key)
      .maybeSingle()

    if (existing) return NextResponse.json({ run: existing, idempotent: true })
  }

  const steps = (((automation.workflow_spec as { steps?: AutomationStep[] } | null)?.steps) ?? [])
  if (steps.length === 0) return NextResponse.json({ error: 'Automation has no steps' }, { status: 400 })
  // Inbox contracts are limited to the inbox beta allowlist (SEC-009): refuse
  // before creating a run, so the denial is a clear 403 rather than a failed run.
  if (steps.some((step) => INBOX_CONTRACTS.has(step.contract)) && !canUseGmailInbox(user)) {
    return NextResponse.json(inboxBetaResponseBody(), { status: 403 })
  }

  const now = new Date()
  const contractTtlSeconds = parsed.data.contract_ttl_seconds
  const contractExpiresAt = new Date(now.getTime() + contractTtlSeconds * 1000).toISOString()
  const runIdempotency = parsed.data.idempotency_key ?? `manual:${id}:${now.toISOString()}`

  const { data: run, error: runError } = await supabase
    .from('automation_runs')
    .insert({
      automation_id: id,
      user_id: user.id,
      trigger_source: parsed.data.trigger_source,
      status: 'queued',
      idempotency_key: parsed.data.idempotency_key ?? null,
      risk_policy: parsed.data.risk_policy,
      contract_ttl_seconds: contractTtlSeconds,
      contract_expires_at: contractExpiresAt,
      input_payload: parsed.data.input_payload,
    })
    .select('*')
    .single()

  if (runError || !run) {
    return NextResponse.json({ error: runError?.message ?? 'Failed to create run' }, { status: 500 })
  }

  const plan = planRunSteps(run.id, user.id, runIdempotency, steps, now)
  if (!plan.ok) {
    await supabase
      .from('automation_runs')
      .update({ status: 'failed', error: plan.error })
      .eq('id', run.id)
      .eq('user_id', user.id)
    return NextResponse.json({ error: plan.error }, { status: 400 })
  }

  const { error: stepsError } = await supabase.from('automation_run_steps').insert(plan.steps)
  if (stepsError) return NextResponse.json({ error: stepsError.message }, { status: 500 })

  if (plan.hasImmediateConfirmation) {
    await supabase
      .from('automation_runs')
      .update({ status: 'awaiting_confirmation' })
      .eq('id', run.id)
      .eq('user_id', user.id)
  }

  await insertAudit(supabase, user.id, 'automation_run', run.id, 'AUTOMATION_RUN_CREATED', {
    source: 'api/automations/:id/run POST',
    step_count: steps.length,
    awaiting_confirmation: plan.hasImmediateConfirmation,
    risk_policy: parsed.data.risk_policy,
    contract_expires_at: contractExpiresAt,
  })

  if (!plan.hasImmediateConfirmation) {
    let dispatched = false

    // Try n8n first, fall back to local dispatch on failure
    if (n8nConfigured()) {
      try {
        await triggerN8nAutomationRun({
          run_id: run.id,
          automation_id: id,
          user_id: user.id,
        })
        dispatched = true
      } catch (err) {
        console.warn('[automation/run] n8n trigger failed, falling back to local dispatch:', err instanceof Error ? err.message : err)
      }
    }

    if (!dispatched) {
      try {
        await triggerLocalDispatch(request, run.id, user.id)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Dispatch failed'
        const upgradeUrl = err instanceof DispatchError ? err.upgradeUrl : undefined
        await supabase
          .from('automation_runs')
          .update({ status: 'failed', error: message })
          .eq('id', run.id)
          .eq('user_id', user.id)
        return NextResponse.json({
          error: message,
          ...(upgradeUrl ? { upgrade_url: upgradeUrl } : {}),
        }, { status: 500 })
      }
    }
  }

  return NextResponse.json({ run, awaiting_confirmation: plan.hasImmediateConfirmation })
}
