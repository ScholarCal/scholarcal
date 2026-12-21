import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { updateTaskSchema } from '@/lib/tasks/schema'
import { insertAudit, requireUser } from '@/lib/tasks/api'
import { planStudyBlocksForTask, shouldAutoPlanTask } from '@/lib/planning/studyTriggers'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const { data, error } = await supabase
    .from('tasks')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !data) return NextResponse.json({ error: 'Task not found' }, { status: 404 })
  return NextResponse.json({ task: data })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = updateTaskSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  const patch: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
  }

  if (patch.status === 'completed' && !patch.completed_at) {
    patch.completed_at = new Date().toISOString()
  }

  if (patch.status && patch.status !== 'completed') {
    patch.completed_at = null
  }

  const { data, error } = await supabase
    .from('tasks')
    .update(patch)
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Task not found or update failed' }, { status: 404 })
  }

  await insertAudit(supabase, user.id, 'task', data.id, 'TASK_UPDATED', {
    source: 'api/tasks/:id PATCH',
    updated_fields: Object.keys(parsed.data),
  })

  if (shouldAutoPlanTask(data as any)) {
    await planStudyBlocksForTask({
      db: supabase,
      userId: user.id,
      taskId: data.id,
    }).catch((error) => {
      console.error('[tasks.update.autoPlan.error]', {
        taskId: data.id,
        userId: user.id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    })
  }

  return NextResponse.json({ task: data })
}
