import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createTaskSchema } from '@/lib/tasks/schema'
import { insertAudit } from '@/lib/tasks/api'
import { planStudyBlocksForTask, shouldAutoPlanTask } from '@/lib/planning/studyTriggers'
import { expireStaleTasks } from '@/lib/tasks/lifecycle'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { supabase, user } = auth

  // Lazy expiration sweep (no cron infra): tasks overdue beyond the grace
  // window transition to canceled so every consumer heals. Best-effort — a
  // sweep failure must never fail the read.
  try {
    await expireStaleTasks({ db: supabase, userId: user.id })
  } catch (sweepError) {
    console.error('[tasks.expireSweep.failed]', {
      userId: user.id,
      error: sweepError instanceof Error ? sweepError.message : String(sweepError),
    })
  }

  const url = new URL(request.url)
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 200)
  const dueBefore = url.searchParams.get('due_before')
  const dueAfter = url.searchParams.get('due_after')
  const priority = url.searchParams.get('priority')
  const rawStatus = url.searchParams.get('status')

  let query = supabase
    .from('tasks')
    .select('*')
    .eq('user_id', user.id)
    .order('due_at', { ascending: true, nullsLast: true })
    .order('priority', { ascending: true })
    .limit(limit)

  if (rawStatus) {
    const statuses = rawStatus.split(',').map((s) => s.trim()).filter(Boolean)
    if (statuses.length > 0) query = query.in('status', statuses)
  }

  if (dueBefore) query = query.lte('due_at', dueBefore)
  if (dueAfter) query = query.gte('due_at', dueAfter)
  if (priority) query = query.eq('priority', priority)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ tasks: data ?? [] })
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = createTaskSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = {
    user_id: user.id,
    title: parsed.data.title,
    notes: parsed.data.notes ?? null,
    due_at: parsed.data.due_at ?? null,
    estimated_hours: parsed.data.estimated_hours ?? null,
    priority: parsed.data.priority,
    status: parsed.data.status ?? 'inbox',
  }

  const { data, error } = await supabase
    .from('tasks')
    .insert(payload)
    .select('*')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Failed to create task' }, { status: 500 })
  }

  await insertAudit(supabase, user.id, 'task', data.id, 'TASK_CREATED', {
    source: 'api/tasks POST',
    priority: data.priority,
    status: data.status,
  })

  if (shouldAutoPlanTask(data as any)) {
    await planStudyBlocksForTask({
      db: supabase,
      userId: user.id,
      taskId: data.id,
    }).catch((error) => {
      console.error('[tasks.create.autoPlan.error]', {
        taskId: data.id,
        userId: user.id,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    })
  }

  return NextResponse.json({ task: data }, { status: 201 })
}
