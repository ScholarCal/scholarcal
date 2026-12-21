import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

export type SharedCalendarInvitationEmail = {
  subject: string
  body: string
}

export type SharedCalendarInviteDelivery =
  | { status: 'sent'; provider: 'google' | 'microsoft' }
  | { status: 'not_connected'; provider: null }

function roleDescription(role: 'editor' | 'viewer'): string {
  return role === 'editor'
    ? 'You can view, add, and edit events.'
    : 'You can view events, but only the owner and editors can make changes.'
}

export function buildSharedCalendarInvitationEmail(input: {
  inviterName: string
  calendarName: string
  role: 'editor' | 'viewer'
  joinUrl: string
}): SharedCalendarInvitationEmail {
  const roleLabel = input.role === 'editor' ? 'an editor' : 'a viewer'
  return {
    subject: `${input.inviterName} invited you to “${input.calendarName}” on ScholarCal`,
    body: [
      `${input.inviterName} invited you to join the shared calendar “${input.calendarName}” as ${roleLabel}.`,
      '',
      roleDescription(input.role),
      '',
      'Accept the invitation:',
      input.joinUrl,
      '',
      'This secure invitation can be used once and expires in 7 days.',
      '',
      '— ScholarCal',
    ].join('\n'),
  }
}

/**
 * Sends from the inviter's connected mail account. Creating the durable invite
 * remains the route's source of truth; this helper reports when no mail account
 * is connected and throws when a configured provider rejects delivery.
 */
export async function deliverSharedCalendarInvitationEmail(input: {
  db: SupabaseClient<Database>
  userId: string
  to: string
  inviterName: string
  calendarName: string
  role: 'editor' | 'viewer'
  joinUrl: string
}): Promise<SharedCalendarInviteDelivery> {
  const message = buildSharedCalendarInvitationEmail(input)
  const providerErrors: string[] = []

  const {
    getGoogleConnection,
    ensureFreshToken: ensureFreshGoogleToken,
    sendGmail,
  } = await import('@/lib/integrations/google')
  const google = await getGoogleConnection(input.db, input.userId)
  if (google) {
    try {
      const fresh = await ensureFreshGoogleToken(input.db, google)
      await sendGmail(fresh, { to: [input.to], subject: message.subject, body: message.body })
      return { status: 'sent', provider: 'google' }
    } catch (error) {
      providerErrors.push(error instanceof Error ? error.message : String(error))
    }
  }

  const {
    getMicrosoftConnection,
    ensureFreshToken: ensureFreshMicrosoftToken,
    sendMicrosoftMail,
  } = await import('@/lib/integrations/microsoft')
  const microsoft = await getMicrosoftConnection(input.db, input.userId)
  if (microsoft) {
    try {
      const fresh = await ensureFreshMicrosoftToken(input.db, microsoft)
      await sendMicrosoftMail(fresh, { to: [input.to], subject: message.subject, body: message.body })
      return { status: 'sent', provider: 'microsoft' }
    } catch (error) {
      providerErrors.push(error instanceof Error ? error.message : String(error))
    }
  }

  if (providerErrors.length > 0) {
    throw new Error(providerErrors.join('; '))
  }
  return { status: 'not_connected', provider: null }
}
