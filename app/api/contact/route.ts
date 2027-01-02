import { watchForm } from '@/lib/honeyTraps/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Public contact form.
 *
 * Persist first, notify second. ScholarCal has no transactional email provider —
 * reminder mail rides on each user's own Gmail/Outlook OAuth, which an anonymous
 * visitor does not have — so notification is best-effort through the sales
 * host's connection. The stored row is the record of truth, and a failed
 * notification must never lose an enquiry or show the sender an error for
 * something that did in fact arrive.
 */

const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: z.string().trim().email('Enter a valid email').max(200),
  // Optional by design — asking for a phone number as a hard requirement costs
  // more leads than it gains.
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  message: z.string().trim().min(1, 'Message is required').max(5000),
  source: z.enum(['contact', 'enterprise', 'careers']).optional(),
})

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const parsed = contactSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Please check the form and try again.', issues: parsed.error.flatten() },
      { status: 400 },
    )
  }

  watchForm(request, '/contact')
  const { name, email, phone, message, source } = parsed.data

  let supabase
  try {
    supabase = createAdminClient()
  } catch {
    return NextResponse.json(
      { error: 'Messages are temporarily unavailable. Please email us directly.' },
      { status: 503 },
    )
  }

  const { data: row, error } = await supabase
    .from('contact_messages')
    .insert({
      name,
      email,
      phone: phone && phone.length > 0 ? phone : null,
      message,
      source: source ?? 'contact',
    } as never)
    .select('id')
    .single()

  if (error) {
    console.error('[contact] failed to store message', error)
    return NextResponse.json(
      { error: 'We could not record that message. Please email us directly.' },
      { status: 502 },
    )
  }

  // Best-effort notification. Deliberately after the insert and deliberately
  // not awaited into the response status: the enquiry is already safe.
  notifyBestEffort(supabase, row as { id: string }, { name, email, phone, message }).catch(
    (err) => console.warn('[contact] notification failed', err),
  )

  return NextResponse.json({ status: 'received' }, { status: 201 })
}

async function notifyBestEffort(
  supabase: ReturnType<typeof createAdminClient>,
  row: { id: string },
  payload: { name: string; email: string; phone?: string; message: string },
) {
  const hostUserId = process.env.ENTERPRISE_HOST_USER_ID
  const notifyTo = process.env.CONTACT_NOTIFY_EMAIL ?? 'hello@scholarcal.com'

  if (!hostUserId) {
    await recordNotifyResult(supabase, row.id, 'ENTERPRISE_HOST_USER_ID not configured')
    return
  }

  try {
    const { getGoogleConnection, ensureFreshToken, sendGmail } = await import(
      '@/lib/integrations/google'
    )
    const connection = await getGoogleConnection(supabase as never, hostUserId)
    if (!connection) throw new Error('sales host has no Google connection')

    const fresh = await ensureFreshToken(supabase as never, connection)
    await sendGmail(fresh, {
      to: [notifyTo],
      // So hitting reply goes to the person who wrote in, not to ourselves.
      replyTo: payload.email,
      subject: `ScholarCal enquiry — ${payload.name}`,
      body: [
        `From: ${payload.name} <${payload.email}>`,
        payload.phone ? `Phone: ${payload.phone}` : null,
        '',
        payload.message,
        '',
        `— stored as contact_messages.id ${row.id}`,
      ]
        .filter((line) => line !== null)
        .join('\n'),
    })

    await supabase
      .from('contact_messages')
      .update({ notified_at: new Date().toISOString(), notify_error: null } as never)
      .eq('id', row.id)
  } catch (error) {
    await recordNotifyResult(
      supabase,
      row.id,
      error instanceof Error ? error.message : String(error),
    )
  }
}

/** Records why a notification failed so an unnotified enquiry is still findable. */
async function recordNotifyResult(
  supabase: ReturnType<typeof createAdminClient>,
  id: string,
  message: string,
) {
  await supabase
    .from('contact_messages')
    .update({ notify_error: message.slice(0, 500) } as never)
    .eq('id', id)
    .then(undefined, () => undefined)
}
