import { organizationRoleLabel } from './coreUi'
import type { OrganizationRole } from './core'

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

/** Direct Resend delivery, like reminders-dispatch. Queue payloads cannot opt into this path. */
export async function sendInvitationEmail(input: {
  email: string; inviter: string; organization: string; role: OrganizationRole
  token: string; expires: string; signup: boolean
}) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('Missing Resend configuration')
  const subject = `${input.inviter} invited you to ${input.organization} on ScholarCal`.replace(/[\r\n]+/g, ' ')
  const url = `https://scholarcal.com/join/org?token=${input.token}`
  const action = input.signup ? 'Sign up and accept' : 'Accept invitation'
  const lines = [
    `${subject} as ${organizationRoleLabel(input.role)}.`,
    ...(input.signup ? ['ScholarCal brings calendars, notes and meetings together. Sign up with this email address to join.'] : []),
    `This invitation expires ${new Date(input.expires).toUTCString()}.`,
  ]
  const signoff = 'Cool regards,\nThe ScholarCal Team'
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.REMINDER_FROM_EMAIL ?? 'ScholarCal <noreply@send.scholarcal.com>',
      reply_to: process.env.REMINDER_REPLY_TO?.trim() || undefined,
      to: [input.email], subject,
      text: [...lines, `${action}: ${url}`, signoff].join('\n\n'),
      html: lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')
        + `<p><a href="${url}">${action}</a></p><p>${signoff.replace('\n', '<br>')}</p>`,
    }),
  })
  if (!response.ok) throw new Error('Resend rejected invitation')
}
