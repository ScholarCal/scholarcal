import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getPlanLimits, requireUser } from '@/lib/automations/api'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  const limits = await getPlanLimits(supabase, user.id)
  return NextResponse.json({ limits })
}
