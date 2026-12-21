import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { cancelWorkflow, confirmStep, skipStep, resolveConflictStep } from '@/lib/workflows/orchestrator'
import { enqueueWorkflowDispatch } from '@/lib/workflows/dispatchQueue'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import {
  describeBatchConflicts,
  findBatchProposalConflicts,
  type BatchProposalStep,
} from '@/lib/scheduling/batchProposalConflicts'
import { clashChoices } from '@/lib/scheduling/clashChoices'
import { bufferMinutesFromRules, resolveSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import { everyCreateStepApproved } from '@/lib/scheduling/conflictOverride'
import { approveBatchConflictOverride, startPlannedBatch } from '@/lib/workflows/batchConflictOverride'

export const dynamic = 'force-dynamic'

async function triggerWorkflowProcessor(request: Request) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return

  const dispatchUrl = new URL('/api/assistant/workflow/process', request.url)
  void fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ limit: 5 }),
  }).catch(() => {})
}

// GET — fetch workflow status + all steps
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: workflowId } = await params

  const auth = await authenticateRequest(request, { apiKeyScope: 'agent:read' })
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data: workflow, error: wfError } = await supabase
    .from('workflows')
    .select('*')
    .eq('id', workflowId)
    .eq('user_id', user.id)
    .single()

  if (wfError || !workflow) {
    return NextResponse.json({ error: 'Workflow not found' }, { status: 404 })
  }

  const { data: steps } = await supabase
    .from('workflow_steps')
    .select('*')
    .eq('workflow_id', workflowId)
    .order('step_order', { ascending: true })

  const awaitingStep = (steps ?? []).find(
    (s: { status: string }) => s.status === 'awaiting_confirmation'
      || s.status === 'awaiting_conflict_resolution'
  ) ?? null

  return NextResponse.json({
    workflow,
    steps: steps ?? [],
    awaitingStep,
  })
}

const actionSchema = z.object({
  action: z.enum(['confirm', 'confirm_all', 'skip', 'cancel', 'resolve_conflict']),
  step_id: z.string().uuid().optional(),
  resolution: z.enum(['use_suggested', 'force', 'skip']).optional(),
  // AST-019: the proposal card's "Schedule anyway" — confirm_all that adds the
  // batch even though it overlaps existing events.
  override_conflicts: z.boolean().optional(),
  decisions: z.array(z.object({
    index: z.number().int().nonnegative(),
    description: z.string(),
    slot: z.object({ date: z.string(), end_date: z.string(), start_time: z.string(), end_time: z.string() }).optional(),
  })).max(100).optional(),
})

type BatchWorkflow = {
  status: string
}

// POST — confirm, skip, or cancel a workflow step
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: workflowId } = await params

  const auth = await authenticateRequest(req, { apiKeyScope: 'agent:write' })
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  // Verify ownership
  const { data: workflow } = await supabase
    .from('workflows')
    .select('id, user_id, status')
    .eq('id', workflowId)
    .eq('user_id', user.id)
    .single()

  if (!workflow) {
    return NextResponse.json({ error: 'Workflow not found' }, { status: 404 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const { action, step_id, resolution, override_conflicts } = parsed.data

  try {
    if (action === 'cancel') {
      const result = await cancelWorkflow(supabase, workflowId)
      return NextResponse.json(result)
    }

    if (action === 'confirm_all') {
      const { data: steps, error: stepsError } = await supabase
        .from('workflow_steps')
        .select('*')
        .eq('workflow_id', workflowId)
        .order('step_order', { ascending: true })
      if (stepsError) throw new Error(stepsError.message)

      const batchWorkflow = workflow as unknown as BatchWorkflow
      const batchSteps = (steps ?? []) as unknown as BatchProposalStep[]

      if (batchWorkflow.status !== 'planning') {
        return NextResponse.json({
          workflowId,
          status: batchWorkflow.status,
          steps: batchSteps,
          awaitingStep: null,
          idempotent: true,
        })
      }

      const decisions = parsed.data.decisions
      let check = await findBatchProposalConflicts(supabase, user.id, batchSteps, decisions ? 7 : 0)
      const moved = new Set<string>()
      if (decisions && check.status === 'checked' && !check.unverifiedProviders.length) {
        const { data: settings } = await (supabase as any).from('user_settings')
          .select('buffer_minutes,day_start_hour,day_end_hour,max_daily_scheduled_hours').eq('user_id', user.id).single()
        const { data: rules } = await (supabase as any).from('user_rules')
          .select('parsed_condition').eq('user_id', user.id).eq('enabled', true)
        const choices = clashChoices(check, batchSteps, resolveSchedulingPreferences(settings, bufferMinutesFromRules(rules)))
        const stale = () => NextResponse.json({ error: 'Availability changed. Request a fresh plan before confirming.' }, { status: 409 })
        if (decisions.length !== choices.length || !override_conflicts) return stale()
        for (const choice of choices) {
          const selected = decisions.find(d => d.index === choice.index)
          if (!selected || selected.description !== choice.description) return stale()
          if (!selected.slot) continue
          if (JSON.stringify(selected.slot) !== JSON.stringify(choice.slot)) return stale()
          const step = batchSteps[choice.index]
          step.params = { ...step.params, ...choice.slot }
          moved.add(step.id)
        }
        check = await findBatchProposalConflicts(supabase, user.id, batchSteps)
        const verified = check
        if (verified.status === 'checked' && verified.conflicts.some(c => {
          const index = batchSteps.findIndex(s => s.id === c.proposed_step_id)
          const approved = decisions.find(d => d.index === index && !d.slot)
          return !approved || approved.description !== describeBatchConflicts(
            verified.conflicts.filter(other => other.proposed_step_id === c.proposed_step_id), verified.windows)
        })) return stale()
      }
      if (check.status === 'invalid') {
        return NextResponse.json({ error: 'Batch proposal contains an incomplete event', code: 'BATCH_PROPOSAL_INVALID' }, { status: 409 })
      }
      if (check.status === 'local_unverified') {
        return NextResponse.json({
          error: 'Calendar availability could not be verified. Please try confirming again.',
          code: 'BATCH_AVAILABILITY_UNVERIFIED',
        }, { status: 503 })
      }
      const { conflicts, unverifiedProviders } = check

      if (unverifiedProviders.length > 0) {
        // Provider adapter errors can contain private external calendar IDs.
        // Keep those details inside the availability boundary and return only
        // the provider-level recovery surface to the client.
        const providerLabels = {
          google: 'Google Calendar',
          microsoft: 'Microsoft Outlook',
          caldav: 'CalDAV',
          calendly: 'Calendly',
        } as const
        const providerSummary = [...new Set(unverifiedProviders
          .map((provider) => providerLabels[provider.provider]))]
          .join(', ')
        return NextResponse.json({
          error: `Could not verify availability with ${providerSummary}. Please retry; if this continues, reconnect the affected provider or review its availability settings.`,
          code: 'BATCH_AVAILABILITY_UNVERIFIED',
          providers: unverifiedProviders.map((provider) => ({
            provider: provider.provider,
            state: provider.state,
            checked_calendar_count: provider.checked_calendar_count,
            checked_at: provider.checked_at,
            error: 'AVAILABILITY_UNVERIFIED',
          })),
        }, { status: 503 })
      }

      // The owner approved the overlap: by tapping "Schedule anyway" now, or
      // earlier in the conversation, when the proposal was built pre-approved
      // (AST-019, AST-020). Either way the clash was already shown to them, so
      // it is recorded instead of refused.
      const overlapApproved = override_conflicts === true || everyCreateStepApproved(batchSteps)
      if (conflicts.length > 0 && !overlapApproved) {
        const hasCalendlyBooking = conflicts.some(
          (conflict) => conflict.provider === 'calendly' && conflict.kind === 'calendly',
        )
        const hasCalendlyAvailabilityBlock = conflicts.some(
          (conflict) => conflict.provider === 'calendly',
        )
        const publicConflicts = conflicts.map((conflict) => {
          if (conflict.provider !== 'calendly') return conflict
          // Calendly event names can contain customer details. The owner needs
          // the source and interval to understand the rejection, not the title.
          const { title: _privateTitle, ...safeConflict } = conflict
          return safeConflict
        })
        return NextResponse.json({
          error: hasCalendlyBooking
            ? 'A proposed time is already taken by a Calendly booking. I left the schedule unchanged.'
            : hasCalendlyAvailabilityBlock
              ? 'A proposed time is blocked in your Calendly availability. I left the schedule unchanged.'
              : `I can’t add this schedule as proposed: ${describeBatchConflicts(conflicts, check.windows)} Nothing was added. Tell me a different time for it, or ask me to schedule it anyway.`,
          code: 'BATCH_AVAILABILITY_CHANGED',
          conflicts: publicConflicts,
        }, { status: 409 })
      }

      if (override_conflicts === true) {
        // Same write path as a normal confirm; each create step now carries
        // `force` and a record of the approval and what it overlaps.
        for (const step of batchSteps.filter(s => moved.has(s.id))) {
          const { error } = await (supabase as any).from('workflow_steps').update({ params: step.params })
            .eq('workflow_id', workflowId).eq('id', step.id)
          if (error) throw new Error(error.message)
        }
        const confirmed = decisions
          ? batchSteps.filter(step => conflicts.some(c => c.proposed_step_id === step.id))
          : batchSteps
        await approveBatchConflictOverride(supabase as any, workflowId, confirmed, 'button', conflicts)
      }

      // This button is the explicit confirmation for every proposed calendar
      // create in the batch. A per-action trust override of `confirm` must not
      // cause the workflow runner to ask the same question again item by item.
      // `deny` remains untouched, as do non-calendar actions such as email.
      // The generated Database type currently omits workflow tables, hence the
      // untyped client.
      const startedWorkflow = await startPlannedBatch(supabase as any, user.id, workflowId)
      if (!startedWorkflow) {
        const { data: latestWorkflow } = await (supabase as any)
          .from('workflows')
          .select('status')
          .eq('id', workflowId)
          .eq('user_id', user.id)
          .maybeSingle()
        return NextResponse.json({
          workflowId,
          status: latestWorkflow?.status ?? 'running',
          steps: batchSteps,
          awaitingStep: null,
          idempotent: true,
        })
      }

      await enqueueWorkflowDispatch(supabase, {
        workflowId,
        userId: user.id,
        action: 'run',
        payload: { source: 'assistant_batch_confirmation' },
      })
      await triggerWorkflowProcessor(req)
      return NextResponse.json({
        workflowId,
        status: 'running',
        steps: batchSteps,
        awaitingStep: null,
        queued: true,
      })
    }

    if (!step_id) {
      return NextResponse.json({ error: 'step_id required for confirm/skip/resolve_conflict' }, { status: 400 })
    }
    if (action === 'resolve_conflict' && !resolution) {
      return NextResponse.json({ error: 'resolution required for resolve_conflict' }, { status: 400 })
    }

    try {
      await enqueueWorkflowDispatch(supabase, {
        workflowId,
        userId: user.id,
        action,
        stepId: step_id,
        payload: action === 'resolve_conflict'
          ? { source: 'assistant_workflow_action', resolution }
          : { source: 'assistant_workflow_action', confirmed_by: auth.authMode === 'api_key' ? 'api_key' : 'owner' },
      })
      await triggerWorkflowProcessor(req)

      const { data: steps } = await supabase
        .from('workflow_steps')
        .select('*')
        .eq('workflow_id', workflowId)
        .order('step_order', { ascending: true })

      return NextResponse.json({
        workflowId,
        status: 'running',
        steps: steps ?? [],
        awaitingStep: null,
        queued: true,
      })
    } catch (dispatchError) {
      const msg = dispatchError instanceof Error ? dispatchError.message : 'dispatch failed'
      if (!msg.toLowerCase().includes('row-level security')) {
        throw dispatchError
      }

      const result = action === 'confirm'
        ? auth.authMode === 'api_key'
          ? await runAsAgent('public_api_agent', () => confirmStep(supabase, user.id, workflowId, step_id))
          : await confirmStep(supabase, user.id, workflowId, step_id)
        : action === 'resolve_conflict'
          ? await resolveConflictStep(supabase, user.id, workflowId, step_id, resolution!)
          : await skipStep(supabase, user.id, workflowId, step_id)

      return NextResponse.json({
        workflowId,
        status: result.status,
        steps: result.steps,
        awaitingStep: result.awaitingStep,
        queued: false,
        dispatch_fallback: 'inline',
      })
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Workflow action failed'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
