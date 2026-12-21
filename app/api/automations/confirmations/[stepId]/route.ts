import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/automations/api'
import { confirmAutomationRunStep } from '@/lib/automations/confirm'
import { canUseGmailInbox, INBOX_CONTRACTS, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional(),
})

async function triggerLocalDispatch(request: Request, runId: string, userId: string) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured for local dispatch fallback')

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
    const body = await res.json().catch(() => ({} as { error?: string }))
    throw new Error(body.error ?? `Local dispatch failed (${res.status})`)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ stepId: string }> }) {
  const { stepId } = await params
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

  const { data: step, error: stepError } = await supabase
    .from('automation_run_steps')
    .select('id, run_id, contract_type')
    .eq('id', stepId)
    .eq('user_id', user.id)
    .eq('status', 'awaiting_confirmation')
    .single()

  if (stepError || !step) return NextResponse.json({ error: 'Confirmation step not found' }, { status: 404 })

  // Approving an inbox step would run a contract that is limited to the inbox
  // beta allowlist (SEC-009); say so instead of failing the run with a 500.
  if (parsed.data.action === 'approve' && INBOX_CONTRACTS.has(String((step as { contract_type?: string | null }).contract_type ?? '')) && !canUseGmailInbox(user)) {
    return NextResponse.json(inboxBetaResponseBody(), { status: 403 })
  }

  const result = await confirmAutomationRunStep(supabase as never, user.id, {
    runId: step.run_id,
    stepId,
    action: parsed.data.action,
    note: parsed.data.note,
    requestUrl: request.url,
  })

  if (!result.ok && parsed.data.action === 'approve') {
    // If n8n trigger fails on approval, recover by dispatching locally.
    await supabase
      .from('automation_runs')
      .update({ status: 'queued', error: null })
      .eq('id', step.run_id)
      .eq('user_id', user.id)

    try {
      await triggerLocalDispatch(request, step.run_id, user.id)
      return NextResponse.json({
        success: true,
        status: 'running',
        run_id: step.run_id,
        step_id: stepId,
        fallback: 'local_dispatch',
      })
    } catch (fallbackErr) {
      const message = fallbackErr instanceof Error ? fallbackErr.message : 'Failed to dispatch approved step'
      return NextResponse.json({ error: `${result.error}; fallback failed: ${message}` }, { status: 500 })
    }
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status ?? 500 })
  }

  return NextResponse.json(result.data)
}
