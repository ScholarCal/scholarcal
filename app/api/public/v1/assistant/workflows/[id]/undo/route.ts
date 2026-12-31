import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { DELETE as cancelEvent } from '@/app/api/events/route'

export const dynamic = 'force-dynamic'

type StepResult = { eventId?: unknown }

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: workflowId } = await params
  const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, revoked, or insufficient API key' }, { status: 401 })
  }

  const { data: workflow, error: workflowError } = await (auth.supabase as any)
    .from('workflows')
    .select('id,user_id,status,created_at')
    .eq('id', workflowId)
    .eq('user_id', auth.user.id)
    .maybeSingle()
  if (workflowError || !workflow) {
    return NextResponse.json({ error: 'Workflow not found' }, { status: 404 })
  }
  if (Date.now() - new Date(workflow.created_at).getTime() > 7 * 86_400_000) {
    return NextResponse.json({
      error: 'The seven-day undo window has ended.',
      code: 'WORKFLOW_UNDO_EXPIRED',
    }, { status: 410 })
  }
  if (!['completed', 'cancelled'].includes(workflow.status)) {
    return NextResponse.json({
      error: 'Only a completed workflow can be undone.',
      code: 'WORKFLOW_NOT_UNDOABLE',
    }, { status: 409 })
  }

  const { data: steps, error: stepsError } = await (auth.supabase as any)
    .from('workflow_steps')
    .select('id,action,status,result')
    .eq('workflow_id', workflowId)
    .eq('action', 'create_event')
    .eq('status', 'completed')
  if (stepsError) {
    return NextResponse.json({ error: stepsError.message }, { status: 500 })
  }

  const eventIds = Array.from(new Set<string>((steps ?? []).flatMap((step: { result?: StepResult | null }): string[] =>
    typeof step.result?.eventId === 'string' ? [step.result.eventId] : [])))
  if (eventIds.length === 0) {
    return NextResponse.json({
      error: 'This workflow has no receipt-backed events to undo.',
      code: 'WORKFLOW_HAS_NO_UNDO_RECEIPTS',
    }, { status: 409 })
  }
  if (workflow.status === 'cancelled') {
    return NextResponse.json({
      success: true,
      workflow_id: workflowId,
      canceled_event_ids: eventIds,
      receipts: [],
      warnings: [],
      idempotent: true,
    })
  }
  const authorization = request.headers.get('authorization') ?? ''
  const receipts: Array<Record<string, unknown>> = []

  for (const eventId of eventIds) {
    const response = await cancelEvent(new Request(
      new URL(`${authorization.startsWith("Bearer sc_at_") ? "/api/public/v1/events" : "/api/events"}?id=${encodeURIComponent(eventId)}&command_id=${crypto.randomUUID()}`, request.url),
      { method: 'DELETE', headers: { Authorization: authorization } },
    ))
    const body = await response.json().catch(() => ({}))
    receipts.push({ event_id: eventId, ...body, http_status: response.status })
  }

  const failed = receipts.filter((receipt) => Number(receipt.http_status) >= 400)
  if (failed.length === 0) {
    await (auth.supabase as any).from('workflows').update({
      status: 'cancelled',
      updated_at: new Date().toISOString(),
    }).eq('id', workflowId).eq('user_id', auth.user.id)
  }

  return NextResponse.json({
    success: failed.length === 0,
    workflow_id: workflowId,
    canceled_event_ids: receipts.filter((receipt) => Number(receipt.http_status) < 400).map((receipt) => receipt.event_id),
    receipts,
    warnings: failed.map((receipt) => `Could not cancel ${receipt.event_id}`),
  }, { status: failed.length === 0 ? 200 : 207 })
}
