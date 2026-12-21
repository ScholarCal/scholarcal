import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { completeTaskSchema } from '@/lib/tasks/schema'
import { insertAudit } from '@/lib/tasks/api'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: taskId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const parsed = completeTaskSchema.safeParse(body)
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

  if (task.status === 'completed') {
    return NextResponse.json({ task, idempotent: true })
  }

  const completedAt = parsed.data.completed_at ?? new Date().toISOString()

  const { data: updatedTask, error: updateError } = await supabase
    .from('tasks')
    .update({
      status: 'completed',
      completed_at: completedAt,
      updated_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('user_id', user.id)
    .select('*')
    .single()

  if (updateError || !updatedTask) {
    return NextResponse.json({ error: updateError?.message ?? 'Failed to complete task' }, { status: 500 })
  }

  const { data: activeBlocks } = await supabase
    .from('task_blocks')
    .select('id, user_event_id')
    .eq('task_id', taskId)
    .eq('user_id', user.id)
    .in('block_state', ['tentative', 'confirmed'])

  if (activeBlocks && activeBlocks.length > 0) {
    const ids = activeBlocks.map((b) => b.id)
    const eventIds = activeBlocks.map((b) => b.user_event_id)

    await supabase
      .from('task_blocks')
      .update({ block_state: 'completed', updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', user.id)

    await supabase
      .from('user_events')
      .update({ status: 'completed' })
      .in('id', eventIds)
      .eq('user_id', user.id)
  }

  await insertAudit(supabase, user.id, 'task', taskId, 'TASK_COMPLETED', {
    source: 'api/tasks/:id/complete POST',
    completed_at: completedAt,
    idempotency_key: parsed.data.idempotency_key ?? null,
  })

  return NextResponse.json({ task: updatedTask, completed_at: completedAt })
}
