import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { canUserIdUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

const messageIdSchema = z.string().uuid()

// Agent-facing read of a single inbox message, authenticated by API key +
// agent:read. A message that isn't the key owner's is 404, never leaked.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }
  if (!(await canUserIdUseGmailInbox(supabase, auth.userId))) {
    return NextResponse.json(inboxBetaResponseBody(), { status: 403 })
  }

  const parsedId = messageIdSchema.safeParse((await params).messageId)
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid message id' }, { status: 400 })
  }

  const { data, error } = await (supabase as any)
    .from('inbox_messages')
    .select('*')
    .eq('id', parsedId.data)
    .eq('user_id', auth.userId)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Message not found' }, { status: 404 })

  return NextResponse.json({ success: true, message: data })
}
