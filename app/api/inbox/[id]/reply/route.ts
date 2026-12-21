import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'
import { buildReplyPrompt } from '@/lib/inbox/replyDrafter'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inbox/[id]/reply — generate a draft reply for an inbox message
 * Body: { instructions?: string }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canUseGmailInbox(user)) return NextResponse.json(inboxBetaResponseBody(), { status: 403 })

  const { id } = await params

  // Load the message
  const { data: message, error } = await supabase
    .from('inbox_messages')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !message) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  }

  const body = await request.json().catch(() => ({}))

  // Build the prompt (caller can use it with their LLM)
  const prompt = buildReplyPrompt(
    {
      fromEmail: message.from_email,
      fromName: message.from_name,
      subject: message.subject,
      bodyPreview: message.body_preview,
      receivedAt: message.received_at,
    },
    {
      userName: user.user_metadata?.name ?? user.email ?? 'User',
      userEmail: user.email ?? '',
    },
    [], // thread history — future enhancement
    body.instructions
  )

  return NextResponse.json({ prompt, messageId: id })
}
