export type InvitationTimeInput = {
  proposed_start_time: string
  proposed_end_time: string
  all_day: boolean
}
export function formatInvitationTime(
  invitation: InvitationTimeInput,
  locale?: string,
  timeZone?: string,
): string {
  const start = new Date(invitation.proposed_start_time)
  const end = new Date(invitation.proposed_end_time)
  if (invitation.all_day) {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    }).format(start)
  }
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone,
  }).format(start)
  const startTime = new Intl.DateTimeFormat(locale, {
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone,
  }).format(start)
  const endTime = new Intl.DateTimeFormat(locale, {
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone,
  }).format(end)
  return `${date}, ${startTime}–${endTime}`
}
