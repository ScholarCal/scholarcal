import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sendMailSchema, sendUserMail } from '@/lib/mail/sendUserMail'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = sendMailSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const result = await sendUserMail({ supabase, user, input: parsed.data })
  return NextResponse.json(result.body, { status: result.status })
}
