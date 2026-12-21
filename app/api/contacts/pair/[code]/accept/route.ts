import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { enqueueContactNotification } from '@/lib/notifications/contactNotifications'

export const dynamic = 'force-dynamic'

/**
 * POST /api/contacts/pair/[code]/accept — redeem a pairing code.
 *
 * The authenticated user accepts a pairing code that someone else generated.
 * This creates a mutual contact-connection request between the two users.
 *
 * Guard rails:
 * - Expired codes are rejected.
 * - A user cannot pair with themselves.
 * - An already-used code is rejected.
 * - If the users are already connected, the endpoint succeeds silently.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth
  const admin = createAdminClient()

  // Look up the token
  const { data: token, error: tokenError } = await (admin as any)
    .from('contact_pairing_tokens')
    .select('id, user_id, expires_at, redeemed_by')
    .eq('code', code)
    .maybeSingle()

  if (tokenError) {
    console.error('[contacts.pair.accept] Token lookup failed:', tokenError)
    return NextResponse.json({ error: 'Could not process this pairing link.' }, { status: 500 })
  }
  if (!token) {
    return NextResponse.json({ error: 'This pairing link is invalid or has expired.' }, { status: 404 })
  }
  if (new Date(token.expires_at) < new Date()) {
    return NextResponse.json({ error: 'This pairing link has expired. Ask them to share a new one.' }, { status: 410 })
  }
  if (token.redeemed_by) {
    return NextResponse.json({ error: 'This pairing link has already been used.' }, { status: 409 })
  }
  if (token.user_id === user.id) {
    return NextResponse.json({ error: 'You cannot pair with yourself.' }, { status: 400 })
  }

  // Mark the token as redeemed
  const { error: redeemError } = await (admin as any)
    .from('contact_pairing_tokens')
    .update({ redeemed_by: user.id, redeemed_at: new Date().toISOString() })
    .eq('id', token.id)
    .is('redeemed_by', null)

  if (redeemError) {
    console.error('[contacts.pair.accept] Token redeem failed:', redeemError)
    return NextResponse.json({ error: 'Could not process this pairing link.' }, { status: 500 })
  }

  // Create mutual contact connection using the existing RPC
  // The user who generated the code becomes the "requester" in the contact model
  try {
    // auth.users is not reachable through PostgREST — `.from('auth.users')`
    // returns an error, not a row, so this silently produced "A ScholarCal
    // user" for every pairing and an undefined email below it.
    const { data: generatorAccount } = await admin.auth.admin.getUserById(token.user_id)
    const generatorEmail = generatorAccount.user?.email ?? null
    const generatorName = (generatorAccount.user?.user_metadata?.full_name as string | undefined)
      || generatorEmail
      || 'A ScholarCal user'

    const redeemerName = user.user_metadata?.full_name
      || user.email
      || 'A ScholarCal user'

    // Both rows are written with the service-role client. `contacts` is an
    // owner-only table, so the redeemer's own client cannot create the row that
    // belongs to the generator — that half was being silently rejected by RLS,
    // leaving the pairing one-sided.
    await (admin as any)
      .from('contacts')
      .upsert({
        user_id: token.user_id,
        name: redeemerName,
        email: user.email,
        notes: 'Connected via pairing link',
      }, { onConflict: 'user_id,email', ignoreDuplicates: true })

    await (admin as any)
      .from('contacts')
      .upsert({
        user_id: user.id,
        name: generatorName,
        email: generatorEmail,
        notes: 'Connected via pairing link',
      }, { onConflict: 'user_id,email', ignoreDuplicates: true })

    // Queue connection requests using the existing RPC
    const { data: redeemerContact } = await (admin as any)
      .from('contacts')
      .select('id')
      .eq('user_id', user.id)
      .eq('email', generatorEmail)
      .maybeSingle()

    if (redeemerContact?.id) {
      await (supabase as any).rpc('queue_contact_connection_request', {
        p_contact_id: redeemerContact.id,
      }).catch(() => undefined) // Best effort — the contact record is the important part
    }

    // Notify the generator
    await enqueueContactNotification({
      type: 'contact_request_received',
      target: { userId: token.user_id, entityId: redeemerContact?.id },
      peerName: redeemerName,
    }).catch((cause) => {
      console.error('[contacts.pair.accept] Notification failed:', cause)
    })

    return NextResponse.json({
      success: true,
      message: `Connected with ${generatorName}!`,
    })
  } catch (cause) {
    console.error('[contacts.pair.accept] Connection creation failed:', cause)
    return NextResponse.json({
      error: 'The pairing link was accepted but the connection could not be created. Please try again.',
    }, { status: 500 })
  }
}
