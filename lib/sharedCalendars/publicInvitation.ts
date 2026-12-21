import { createHash } from 'node:crypto'
import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'

export type PublicSharedCalendarInvitation = {
  calendarId: string
  calendarName: string
  calendarColor: string
  ownerName: string
  role: 'editor' | 'viewer'
}

function userDisplayName(user: { email?: string | null; user_metadata?: Record<string, unknown> } | null): string {
  if (!user) return 'Someone'
  const metadata = user.user_metadata ?? {}
  const candidates = [metadata.full_name, metadata.name, metadata.display_name]
  const named = candidates.find((value) => typeof value === 'string' && value.trim().length > 0)
  if (typeof named === 'string') return named.trim()
  return user.email?.split('@')[0] || 'Someone'
}

/** Minimal token-backed preview used for the public landing page and link card. */
export const getPublicSharedCalendarInvitation = cache(async (
  token: string,
): Promise<PublicSharedCalendarInvitation | null> => {
  if (!token || token.length > 512) return null
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const db = createAdminClient()
  const { data: invitation, error } = await (db as any).from('shared_calendar_invitations')
    .select('calendar_id,role,expires_at,declined_at,consumed_at')
    .eq('token_hash', tokenHash)
    .maybeSingle()
  if (error || !invitation || invitation.declined_at || invitation.consumed_at) return null
  if (Date.parse(invitation.expires_at) <= Date.now()) return null

  const { data: calendar } = await (db as any).from('shared_calendars')
    .select('id,name,color,owner_id')
    .eq('id', invitation.calendar_id)
    .maybeSingle()
  if (!calendar) return null

  const { data: ownerResult } = await db.auth.admin.getUserById(calendar.owner_id)
  return {
    calendarId: calendar.id,
    calendarName: calendar.name?.trim() || 'Shared calendar',
    calendarColor: calendar.color || '#6366f1',
    ownerName: userDisplayName(ownerResult.user as any),
    role: invitation.role === 'editor' ? 'editor' : 'viewer',
  }
})

export function sharedCalendarInvitationCard(preview: PublicSharedCalendarInvitation | null): {
  title: string
  description: string
} {
  if (!preview) {
    return {
      title: 'Shared calendar invitation | ScholarCal',
      description: 'Open this secure ScholarCal link to review a shared calendar invitation.',
    }
  }
  const article = preview.role === 'editor' ? 'an' : 'a'
  return {
    title: `Join ${preview.ownerName}’s shared calendar`,
    description: `${preview.ownerName} invited you to join “${preview.calendarName}” as ${article} ${preview.role} on ScholarCal.`,
  }
}
