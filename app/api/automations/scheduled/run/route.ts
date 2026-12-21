import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { type AutomationStep } from '@/lib/automations/schema'
import { cronMatchesNow, scheduleBucketKey } from '@/lib/automations/cron'
import { n8nConfigured, triggerN8nAutomationRun } from '@/lib/automations/n8n'
import { planRunSteps } from '@/lib/automations/runPlanner'

export const dynamic = 'force-dynamic'

const requestSchema = z.object({
  dry_run: z.boolean().optional().default(false),
  max_automations: z.number().int().positive().max(500).optional().default(200),
  user_id: z.string().uuid().optional(),
})

function hasServiceRoleAuth(request: Request): boolean {
  const authHeader = request.headers.get('Authorization')
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  return Boolean(serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`)
}

function normalizeSteps(workflowSpec: unknown): AutomationStep[] {
  const raw = (workflowSpec as { steps?: unknown[] } | null)?.steps ?? []
  if (!Array.isArray(raw)) return []
  return raw as AutomationStep[]
}

function highestRisk(steps: AutomationStep[]): 'LOW' | 'MED' | 'HIGH' | 'IRREVERSIBLE' {
  const rank = { LOW: 0, MED: 1, HIGH: 2, IRREVERSIBLE: 3 }
  return steps.reduce<'LOW' | 'MED' | 'HIGH' | 'IRREVERSIBLE'>(
    (acc, s) => (rank[s.risk] > rank[acc] ? s.risk : acc),
    'LOW',
  )
}

async function triggerLocalDispatch(request: Request, runId: string, userId: string) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured for local dispatch fallback')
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
    const text = await res.text()
    throw new Error(`Local dispatch failed (${res.status}): ${text}`)
  }
}

// Vercel Cron entry point: GET with `Authorization: Bearer ${CRON_SECRET}`.
// Runs the same sweep as a service-role POST across all users.
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('Authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return runScheduledSweep(request, { dry_run: false, max_automations: 200 }, { serviceCall: true, callerUserId: null })
}

export async function POST(request: Request) {
  let bodyRaw: unknown = {}
  try {
    bodyRaw = await request.json()
  } catch {
    // optional body
  }

  const parsedBody = requestSchema.safeParse(bodyRaw)
  if (!parsedBody.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsedBody.error.flatten() }, { status: 400 })
  }

  const serviceCall = hasServiceRoleAuth(request)
  let callerUserId: string | null = null

  if (!serviceCall) {
    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    if (error || !user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    callerUserId = user.id
  }

  return runScheduledSweep(request, parsedBody.data, { serviceCall, callerUserId })
}

async function runScheduledSweep(
  request: Request,
  options: z.infer<typeof requestSchema>,
  auth: { serviceCall: boolean; callerUserId: string | null },
) {
  const { serviceCall, callerUserId } = auth
  // A cookie client is RLS-scoped to the caller; cross-user sweeps need the
  // service-role client.
  const supabase = serviceCall ? createAdminClient() : await createClient()
  const parsedBody = { data: options }

  const now = new Date()
  const bucket = scheduleBucketKey(now)

  let query = supabase
    .from('automations')
    .select('*')
    .eq('state', 'active')
    .eq('trigger_type', 'schedule')
    .order('created_at', { ascending: true })
    .limit(parsedBody.data.max_automations)

  if (parsedBody.data.user_id) {
    query = query.eq('user_id', parsedBody.data.user_id)
  } else if (!serviceCall && callerUserId) {
    query = query.eq('user_id', callerUserId)
  }

  const { data: automations, error: automationsError } = await query
  if (automationsError) {
    return NextResponse.json({ error: automationsError.message }, { status: 500 })
  }

  const due: Array<Record<string, unknown>> = []
  const skipped: Array<Record<string, unknown>> = []
  const triggered: Array<Record<string, unknown>> = []

  for (const automation of automations ?? []) {
    const triggerConfig = (automation.trigger_config ?? {}) as { cron?: string; timezone?: string; run_at?: string }
    const cronExpr = triggerConfig.cron
    const tz = triggerConfig.timezone ?? 'UTC'
    const runAtRaw = triggerConfig.run_at
    // One-shot automations carry run_at instead of cron: due once `now` has
    // passed the instant (tolerates a coarse sweep cadence), then completed.
    const isOneShot = typeof runAtRaw === 'string' && runAtRaw.length > 0

    if (isOneShot) {
      const runAt = new Date(runAtRaw)
      if (Number.isNaN(runAt.getTime())) {
        skipped.push({ automation_id: automation.id, reason: 'invalid_run_at' })
        continue
      }
      if (runAt.getTime() > now.getTime()) {
        skipped.push({ automation_id: automation.id, reason: 'not_due' })
        continue
      }
    } else {
      if (!cronExpr || typeof cronExpr !== 'string') {
        skipped.push({ automation_id: automation.id, reason: 'missing_cron' })
        continue
      }

      let matches = false
      try {
        matches = cronMatchesNow(cronExpr, now, tz)
      } catch (e) {
        skipped.push({ automation_id: automation.id, reason: `invalid_cron:${(e as Error).message}` })
        continue
      }

      if (!matches) {
        skipped.push({ automation_id: automation.id, reason: 'not_due' })
        continue
      }
    }

    const idempotencyKey = isOneShot
      ? `scheduled:${automation.id}:once`
      : `scheduled:${automation.id}:${bucket}`

    const { data: existingRun } = await supabase
      .from('automation_runs')
      .select('id, status')
      .eq('user_id', automation.user_id)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle()

    if (existingRun) {
      skipped.push({ automation_id: automation.id, reason: 'already_triggered', run_id: existingRun.id })
      continue
    }

    const steps = normalizeSteps(automation.workflow_spec)
    if (steps.length === 0) {
      skipped.push({ automation_id: automation.id, reason: 'no_steps' })
      continue
    }

    const hasConfirmation = steps.some((s) => s.confirm)
    due.push({
      automation_id: automation.id,
      user_id: automation.user_id,
      idempotency_key: idempotencyKey,
      has_confirmation: hasConfirmation,
      highest_risk: highestRisk(steps),
    })

    if (parsedBody.data.dry_run) continue

    const contractTtlSeconds = 3600
    const contractExpiresAt = new Date(now.getTime() + contractTtlSeconds * 1000).toISOString()

    const { data: run, error: runError } = await supabase
      .from('automation_runs')
      .insert({
        automation_id: automation.id,
        user_id: automation.user_id,
        trigger_source: 'schedule',
        status: 'queued',
        idempotency_key: idempotencyKey,
        risk_policy: 'static',
        contract_ttl_seconds: contractTtlSeconds,
        contract_expires_at: contractExpiresAt,
        input_payload: isOneShot
          ? {
            run_at: runAtRaw,
            triggered_at: now.toISOString(),
          }
          : {
            bucket,
            cron: cronExpr,
            timezone: tz,
            triggered_at: now.toISOString(),
          },
      })
      .select('*')
      .single()

    if (runError || !run) {
      skipped.push({ automation_id: automation.id, reason: `run_create_failed:${runError?.message ?? 'unknown'}` })
      continue
    }

    const plan = planRunSteps(run.id, automation.user_id, idempotencyKey, steps, now)
    if (!plan.ok) {
      await supabase
        .from('automation_runs')
        .update({ status: 'failed', error: plan.error })
        .eq('id', run.id)
        .eq('user_id', automation.user_id)
      skipped.push({ automation_id: automation.id, reason: `run_plan_failed:${plan.error}`, run_id: run.id })
      continue
    }

    const { error: stepsError } = await supabase
      .from('automation_run_steps')
      .insert(plan.steps)

    if (stepsError) {
      await supabase
        .from('automation_runs')
        .update({ status: 'failed', error: `step_insert_failed:${stepsError.message}` })
        .eq('id', run.id)
        .eq('user_id', automation.user_id)

      skipped.push({ automation_id: automation.id, reason: `step_insert_failed:${stepsError.message}`, run_id: run.id })
      continue
    }

    // A one-shot automation must never re-fire: retire it as soon as its run
    // and steps exist (the run row itself carries any dispatch retry state).
    if (isOneShot) {
      await supabase
        .from('automations')
        .update({ state: 'completed' })
        .eq('id', automation.id)
        .eq('user_id', automation.user_id)
    }

    await supabase.from('audit_events').insert({
      user_id: automation.user_id,
      entity_type: 'automation_run',
      entity_id: run.id,
      event_type: 'AUTOMATION_RUN_CREATED',
      actor_type: 'system',
      actor_id: 'scheduler',
      payload: {
        source: 'api/automations/scheduled/run POST',
        automation_id: automation.id,
        trigger_source: 'schedule',
        ...(isOneShot ? { run_at: runAtRaw } : { bucket }),
        contract_expires_at: contractExpiresAt,
      },
    })

    if (plan.hasImmediateConfirmation) {
      await supabase
        .from('automation_runs')
        .update({ status: 'awaiting_confirmation' })
        .eq('id', run.id)
        .eq('user_id', automation.user_id)
    }

    if (!plan.hasImmediateConfirmation) {
      try {
        if (n8nConfigured()) {
          await triggerN8nAutomationRun({
            run_id: run.id,
            automation_id: automation.id,
            user_id: automation.user_id,
          })
        } else {
          await triggerLocalDispatch(request, run.id, automation.user_id)
        }
      } catch (err) {
        await supabase
          .from('automation_runs')
          .update({ status: 'failed', error: err instanceof Error ? err.message : 'Failed to trigger n8n' })
          .eq('id', run.id)
          .eq('user_id', automation.user_id)

        skipped.push({ automation_id: automation.id, reason: 'n8n_trigger_failed', run_id: run.id })
        continue
      }
    }

    triggered.push({
      automation_id: automation.id,
      run_id: run.id,
      awaiting_confirmation: plan.hasImmediateConfirmation,
    })
  }

  return NextResponse.json({
    now: now.toISOString(),
    bucket,
    dry_run: parsedBody.data.dry_run,
    totals: {
      scanned: (automations ?? []).length,
      due: due.length,
      triggered: triggered.length,
      skipped: skipped.length,
    },
    due,
    triggered,
    skipped,
  })
}
