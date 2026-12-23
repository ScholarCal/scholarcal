import type { OrganizationDb } from './core'

/** Supplemental notices only. Required email is sent directly through Resend. */
export const ORGANIZATION_INVITE_CHANNELS = ['in_app', 'push'] as const
export type OrganizationInviteChannel = typeof ORGANIZATION_INVITE_CHANNELS[number]

/** Web (in-app bell, web push) target: Settings -> Organizations. */
export const ORGANIZATION_SETTINGS_PATH = '/settings?tab=organizations'
/** iPhone app target (mobile/src/lib/deepLinks.ts maps it to Settings). */
export const ORGANIZATION_SETTINGS_DEEP_LINK = 'scholarcal://settings/organizations'

export type OrganizationInviteNotice = {
  organizationId: string
  organizationName: string
  invitationId?: string
  inviteeUserId: string
  inviterName: string | null
  role: string
}

function clean(value: string | null | undefined, fallback: string, max = 80): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  return (text || fallback).slice(0, max)
}

export function organizationInviteIdempotencyKey(organizationId: string, userId: string, channel: OrganizationInviteChannel): string {
  return `org-invite:${organizationId}:${userId}:${channel}`
}

export function buildOrganizationInviteRows(notice: OrganizationInviteNotice, now: Date = new Date()) {
  const inviter = clean(notice.inviterName, 'Someone')
  const organization = clean(notice.organizationName, 'an organization')
  const title = 'Organization invitation'
  const body = `${inviter} invited you to join ${organization}${notice.role === 'admin' ? ' as an admin' : ''}. Open Settings > Organizations to accept or decline.`
  const payload = {
    kind: 'organization_invite',
    organization_id: notice.organizationId,
    url: ORGANIZATION_SETTINGS_PATH,
    deep_link: ORGANIZATION_SETTINGS_DEEP_LINK,
  }
  return ORGANIZATION_INVITE_CHANNELS.map(channel => ({
    user_id: notice.inviteeUserId,
    entity_type: 'organization',
    entity_id: notice.organizationId,
    channel,
    title,
    body,
    payload,
    scheduled_for: now.toISOString(),
    status: 'pending',
    idempotency_key: organizationInviteIdempotencyKey(notice.invitationId ?? notice.organizationId, notice.inviteeUserId, channel),
  }))
}

/** Queue the invite notice. Idempotent per organization, invitee and channel. */
export async function enqueueOrganizationInvite(db: OrganizationDb, notice: OrganizationInviteNotice, now: Date = new Date()): Promise<void> {
  const rows = buildOrganizationInviteRows(notice, now)
  const { error } = await db
    .from('notification_queue')
    .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
  if (error) throw new Error(`Failed to enqueue organization invite: ${error.message}`)
}
