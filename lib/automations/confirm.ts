import type { SupabaseClient } from '@supabase/supabase-js'
import { insertAudit } from './api'
import { n8nConfigured, triggerN8nAutomationRun } from './n8n'

type ConfirmAction = 'approve' | 'reject'

// Mirrors the run route's dispatch: n8n when configured, otherwise the local
// service-role dispatcher. Without this, approving a confirmation in an
// environment with no n8n silently strands the run.
async function dispatchApprovedRun(input: {
  runId: string
  automationId: string
  userId: string
  requestUrl?: string
}) {
  if (n8nConfigured()) {
    try {
      await triggerN8nAutomationRun({
        run_id: input.runId,
        automation_id: input.automationId,
        user_id: input.userId,
      })
      return
    } catch (err) {
      console.warn('[automation/confirm] n8n trigger failed, falling back to local dispatch:', err instanceof Error ? err.message : err)
    }
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey || !input.requestUrl) {
    throw new Error('No automation dispatcher is available to resume the approved run')
  }
  const dispatchUrl = new URL(`/api/agent/runs/${input.runId}/dispatch`, input.requestUrl)
  const res = await fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ user_id: input.userId }),
  })
  if (!res.ok) {
    let errorMsg = `Local dispatch failed (${res.status})`
    try {
      const json = await res.json()
      errorMsg = json.error ?? errorMsg
    } catch { /* ignore parse failure */ }
    throw new Error(errorMsg)
  }
}

export async function confirmAutomationRunStep(
  supabase: SupabaseClient,
  userId: string,
  input: {
    runId: string
    automationId?: string
    stepId?: string
    action: ConfirmAction
    note?: string
    requestUrl?: string
  },
) {
  const runQuery = supabase
    .from('automation_runs')
    .select('*')
    .eq('id', input.runId)
    .eq('user_id', userId)

  const { data: run, error: runError } = input.automationId
    ? await runQuery.eq('automation_id', input.automationId).single()
    : await runQuery.single()

  if (runError || !run) {
    return { ok: false as const, status: 404, error: 'Run not found' }
  }

  let stepQuery = supabase
    .from('automation_run_steps')
    .select('*')
    .eq('run_id', input.runId)
    .eq('user_id', userId)
    .eq('status', 'awaiting_confirmation')

  const { data: step, error: stepError } = input.stepId
    ? await stepQuery.eq('id', input.stepId).maybeSingle()
    : await stepQuery.order('step_order', { ascending: true }).limit(1).maybeSingle()

  if (stepError) {
    return { ok: false as const, status: 500, error: stepError.message }
  }

  if (!step) {
    return { ok: false as const, status: 400, error: 'No step awaiting confirmation' }
  }

  if (input.action === 'reject') {
    await supabase
      .from('automation_run_steps')
      .update({
        status: 'skipped',
        error: input.note ?? 'Rejected by user',
        completed_at: new Date().toISOString(),
      })
      .eq('id', step.id)
      .eq('user_id', userId)

    await supabase
      .from('automation_runs')
      .update({
        status: 'canceled',
        completed_at: new Date().toISOString(),
      })
      .eq('id', input.runId)
      .eq('user_id', userId)

    await insertAudit(supabase, userId, 'automation_run', input.runId, 'AUTOMATION_RUN_REJECTED', {
      source: 'automations.confirm helper',
      step_id: step.id,
      note: input.note ?? null,
    })

    return {
      ok: true as const,
      status: 200,
      data: {
        success: true,
        status: 'canceled',
        run_id: input.runId,
        step_id: step.id,
      },
    }
  }

  await supabase
    .from('automation_run_steps')
    .update({ status: 'pending', requires_confirmation: false })
    .eq('id', step.id)
    .eq('user_id', userId)

  await supabase
    .from('automation_runs')
    .update({ status: 'queued' })
    .eq('id', input.runId)
    .eq('user_id', userId)

  try {
    await dispatchApprovedRun({
      runId: input.runId,
      automationId: run.automation_id,
      userId,
      requestUrl: input.requestUrl,
    })
  } catch (err) {
    await supabase
      .from('automation_runs')
      .update({ status: 'failed', error: err instanceof Error ? err.message : 'Failed to dispatch approved run' })
      .eq('id', input.runId)
      .eq('user_id', userId)

    return {
      ok: false as const,
      status: 500,
      error: err instanceof Error ? err.message : 'Failed to dispatch approved run',
    }
  }

  await insertAudit(supabase, userId, 'automation_run', input.runId, 'AUTOMATION_RUN_APPROVED', {
    source: 'automations.confirm helper',
    step_id: step.id,
    note: input.note ?? null,
  })

  return {
    ok: true as const,
    status: 200,
    data: {
      success: true,
      status: 'queued',
      run_id: input.runId,
      step_id: step.id,
    },
  }
}
