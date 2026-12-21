import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { unscheduleTaskSchema } from '@/lib/tasks/schema'
import { insertAudit, requireUser } from '@/lib/tasks/api'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: taskId } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const parsed = unscheduleTaskSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { data: task, error: taskError } = await supabase
    .from('tasks')
    .select('*')
    .eq('id', taskId)
    .eq('user_id', user.id)
    .single()

  if (taskError || !task) {
    return NextResponse.json({ error: 'Task not found' }, { status: 404 })
  }

  let blockQuery = supabase
    .from('task_blocks')
    .select('*')
    .eq('task_id', taskId)
    .eq('user_id', user.id)
    .in('block_state', ['tentative', 'confirmed'])
    .order('start_time', { ascending: false })
    .limit(1)

  if (parsed.data.block_id) {
    blockQuery = supabase
      .from('task_blocks')
      .select('*')
      .eq('id', parsed.data.block_id)
      .eq('task_id', taskId)
      .eq('user_id', user.id)
      .limit(1)
  }

  const { data: blocks, error: blockFetchError } = await blockQuery
  if (blockFetchError) return NextResponse.json({ error: blockFetchError.message }, { status: 500 })

  const block = blocks?.[0]
  if (!block) {
    return NextResponse.json({ success: true, idempotent: true, reason: 'No active block found' })
  }

  const nowIso = new Date().toISOString()

  const { data: updatedBlock, error: blockUpdateError } = await supabase
    .from('task_blocks')
    .update({ block_state: 'canceled', updated_at: nowIso })
    .eq('id', block.id)
    .eq('user_id', user.id)
    .select('*')
    .single()

  if (blockUpdateError || !updatedBlock) {
    return NextResponse.json({ error: blockUpdateError?.message ?? 'Failed to unschedule task block' }, { status: 500 })
  }

  await supabase
    .from('user_events')
    .update({ status: 'canceled' })
    .eq('id', block.user_event_id)
    .eq('user_id', user.id)

  const { count: remainingCount } = await supabase
    .from('task_blocks')
    .select('id', { count: 'exact', head: true })
    .eq('task_id', taskId)
    .eq('user_id', user.id)
    .in('block_state', ['tentative', 'confirmed'])

  const nextStatus = (remainingCount ?? 0) > 0 ? 'scheduled' : (task.status === 'completed' ? 'completed' : 'ready')

  const { data: updatedTask } = await supabase
    .from('tasks')
    .update({ status: nextStatus, updated_at: nowIso })
    .eq('id', taskId)
    .eq('user_id', user.id)
    .select('*')
    .single()

  await insertAudit(supabase, user.id, 'task', taskId, 'TASK_BLOCK_UNSCHEDULED', {
    source: 'api/tasks/:id/unschedule POST',
    task_block_id: updatedBlock.id,
    user_event_id: updatedBlock.user_event_id,
    reason: parsed.data.reason ?? null,
    idempotency_key: parsed.data.idempotency_key ?? null,
  })

  return NextResponse.json({ task: updatedTask ?? task, task_block: updatedBlock })
}
