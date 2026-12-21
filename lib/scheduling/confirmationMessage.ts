import type { ConferencingResult } from '@/lib/integrations/types'

export function buildConfirmMessage(
  normalized: { title: string; start_time: string },
  conferencing: ConferencingResult
): string {
  const base = `"${normalized.title}" added to your calendar.`

  if (conferencing.type === 'meet' && conferencing.status === 'success' && conferencing.conferenceLink) {
    return `${base} Google Meet link created.`
  }
  if (conferencing.type === 'meet' && conferencing.status === 'pending') {
    return `${base} Meet link is being generated.`
  }
  if (conferencing.type === 'meet' && conferencing.status === 'failed') {
    return `${base} (Meet link could not be created — ${conferencing.error})`
  }
  return base
}
