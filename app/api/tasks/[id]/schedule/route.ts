import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { scheduleTaskSchema } from '@/lib/tasks/schema'
import { scheduleTaskBlock } from '@/lib/tasks/schedule'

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
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = scheduleTaskSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const result = await scheduleTaskBlock({
      db: supabase,
      userId: user.id,
      taskId,
      input: parsed.data,
      options: { auditSource: 'api/tasks/:id/schedule POST', actorType: 'user', actorId: user.id },
    })

    return NextResponse.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to schedule task block'
    const status = message === 'Task not found' ? 404 : message === 'Invalid time range' ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
