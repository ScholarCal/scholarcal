import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { heldEmailDesk } from '@/lib/mail/heldEmails'
import { runAsOwner } from '@/lib/integrations/googleMcp/origin'

export const dynamic = 'force-dynamic'

const actionSchema = z.object({ action: z.enum(['send', 'discard']) })

/**
 * The owner's Send or Discard on one held email (SEC-013). This press is the
 * only way a held email leaves ScholarCal. API keys are refused here.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await authenticateRequest(request)
  if (!auth || auth.authMode === 'api_key') return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const parsed = actionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'action must be send or discard' }, { status: 400 })

  const desk = heldEmailDesk()
  if (parsed.data.action === 'discard') {
    const discarded = await desk.discard(auth.user.id, id)
    return discarded
      ? NextResponse.json({ status: 'discarded' })
      : NextResponse.json({ error: 'This email is no longer waiting to be sent.' }, { status: 409 })
  }

  const outcome = await runAsOwner(() => desk.send(auth.user, id))
  switch (outcome.status) {
    case 'sent':
      return NextResponse.json({ status: 'sent', provider_message_id: outcome.providerMessageId })
    case 'not_pending':
      return NextResponse.json({ error: 'This email was already sent or discarded.' }, { status: 409 })
    case 'not_sent':
      return NextResponse.json({ status: 'not_sent', ...outcome.body }, { status: outcome.httpStatus })
    case 'failed':
      return NextResponse.json({
        status: 'failed',
        ...outcome.body,
        message: 'The email may not have gone out. Check your Sent folder before writing again.',
      }, { status: outcome.httpStatus })
  }
}
