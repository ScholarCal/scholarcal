/**
 * POST /api/onboarding
 *   Saves onboarding survey responses and marks onboarding as complete.
 *   Body: { responses: [{ question_key: string, response: string[] }] }
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  responses: z.array(
    z.object({
      question_key: z.string().min(1).max(100),
      response: z.array(z.string()),
    }),
  ),
})

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid body', details: parsed.error.flatten() }, { status: 400 })
  }

  const { responses } = parsed.data

  // Insert each response
  if (responses.length > 0) {
    const rows = responses.map((r) => ({
      user_id: user.id,
      question_key: r.question_key,
      response: r.response,
    }))

    const { error: insertError } = await supabase
      .from('onboarding_responses')
      .insert(rows as never)

    if (insertError) {
      return NextResponse.json({ error: 'Failed to save responses' }, { status: 500 })
    }
  }

  // Mark onboarding as completed
  const { error: updateError } = await supabase
    .from('user_settings')
    .update({ onboarding_completed_at: new Date().toISOString() } as never)
    .eq('user_id', user.id as never)

  if (updateError) {
    // Best-effort — responses were saved
    console.error('Failed to update onboarding_completed_at:', updateError)
  }

  return NextResponse.json({ success: true })
}
