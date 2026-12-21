import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { insertAudit, requireUser } from '@/lib/automations/api'

export const dynamic = 'force-dynamic'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const { data: automation, error } = await supabase
    .from('automations')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !automation) return NextResponse.json({ error: 'Automation not found' }, { status: 404 })

  if (automation.state !== 'validated' && automation.state !== 'paused') {
    return NextResponse.json({ error: 'Automation must be validated or paused before activation' }, { status: 400 })
  }

  const { data: updated, error: updateError } = await supabase
    .from('automations')
    .update({ state: 'active', updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .single()

  if (updateError || !updated) {
    return NextResponse.json({ error: updateError?.message ?? 'Activation failed' }, { status: 500 })
  }

  await insertAudit(supabase, user.id, 'automation', id, 'AUTOMATION_ACTIVATED', {
    source: 'api/automations/:id/activate POST',
  })

  return NextResponse.json({ automation: updated })
}
