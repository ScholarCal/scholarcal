import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/tasks/api'
import { planStudyBlocksForTask } from '@/lib/planning/studyTriggers'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: taskId } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: { force?: boolean } = {}
  try {
    body = await request.json()
  } catch {
    // No body is fine — defaults apply
  }

  try {
    const result = await planStudyBlocksForTask({
      db: supabase,
      userId: user.id,
      taskId,
      force: body.force === true,
    })

    return NextResponse.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to generate study plan'
    const status = message === 'Task not found' ? 404 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
