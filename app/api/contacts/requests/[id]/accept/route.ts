import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { provisionInternalContactPair } from '@/lib/contacts/connections'
import { enqueueContactNotification } from '@/lib/notifications/contactNotifications'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { id } = await params
  const { data: pendingRequest, error: requestError } = await (supabase as any)
    .from('contact_connection_requests')
    .select('id, requester_user_id')
    .eq('id', id)
    .eq('recipient_user_id', user.id)
    .eq('status', 'pending')
    .maybeSingle()

  if (requestError) return NextResponse.json({ error: requestError.message }, { status: 500 })
  if (!pendingRequest) return NextResponse.json({ error: 'Pending incoming request not found' }, { status: 404 })

  let serviceDb
  try {
    serviceDb = getClawServiceDb()
  } catch {
    return NextResponse.json({ error: 'Internal agent pairing is not configured' }, { status: 503 })
  }

  const { data: requesterResult, error: requesterError } = await serviceDb.auth.admin.getUserById(
    pendingRequest.requester_user_id,
  )
  if (requesterError || !requesterResult.user) {
    return NextResponse.json({ error: 'The requesting account is no longer available' }, { status: 409 })
  }

  try {
    const pairing = await provisionInternalContactPair({
      serviceDb,
      requester: requesterResult.user,
      recipient: user,
      registryHost: process.env.CLAW_REGISTRY_HOST,
      registryOrigin: process.env.CLAW_REGISTRY_ISSUER,
    })

    const { data, error } = await (supabase as any).rpc('accept_contact_connection_request', {
      p_request_id: id,
      p_recipient_agent_did: pairing.recipientAgent.did,
      p_requester_agent_did: pairing.requesterAgent.did,
      p_recipient_agent_name: pairing.recipientAgent.name,
      p_requester_agent_name: pairing.requesterAgent.name,
      p_proxy_origin: pairing.proxyOrigin,
    })
    if (error) return NextResponse.json({ error: error.message }, { status: 409 })

    const result = Array.isArray(data) ? data[0] : data

    // Notify the requester that their request was accepted
    const accepterName = user.user_metadata?.full_name || user.email || 'Someone'
    await enqueueContactNotification({
      type: 'contact_request_accepted',
      target: { userId: pendingRequest.requester_user_id, entityId: result?.connection_id ?? id },
      peerName: accepterName,
    }).catch((err) => console.error('[contacts.accept.notify] Failed to enqueue notification:', err))

    return NextResponse.json({
      accepted: true,
      connection: { id: result?.connection_id, agent_pairing: result?.paired ? 'active' : 'failed' },
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not establish the internal agent pair' },
      { status: 500 },
    )
  }
}
