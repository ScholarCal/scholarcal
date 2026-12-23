import type { DeepLinkTarget } from '../types'

/** STD-006: Notes target that opens the Study view (`scholarcal://notes/study`, `/notes?study=due`). */
export const STUDY_TARGET = 'study'

export function parseDeepLink(url: string): DeepLinkTarget | null {
  let parsed: URL
  try {
    parsed = new URL(url, 'https://scholarcal.com')
  } catch {
    return null
  }
  const path = parsed.protocol === 'scholarcal:' ? `${parsed.hostname}${parsed.pathname}` : parsed.pathname
  if (parsed.protocol !== 'scholarcal:' && (!['http:', 'https:'].includes(parsed.protocol) || !['scholarcal.com', 'www.scholarcal.com'].includes(parsed.hostname))) return null
  if (parsed.searchParams.get('notifications') === '1') return { tab: 'assistant' }
  // IOS-010: the Control Center controls and App Shortcuts open these. Only the
  // app's own scheme, so a web page link can never trigger them.
  if (parsed.protocol === 'scholarcal:') {
    // DEV-041: a finished, failed or timed-out job's push (scholarcal://agent-jobs/{id}).
    const job = path.match(/^agent-jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i)
    if (job) return { tab: 'assistant', action: 'agent-job', entityId: job[1].toLowerCase() }
    const action = actionLink(parsed.hostname, parsed.pathname, parsed.searchParams)
    if (action) return action
  }
  const eventId = parsed.searchParams.get('event')
  if (eventId && /(?:calendar|dashboard)/.test(path)) return { tab: 'calendar', entityId: eventId }
  const eventMatch = path.match(/(?:^|\/)events?\/([^/]+)/)
  if (eventMatch) return { tab: 'calendar', entityId: eventMatch[1] }
  const taskMatch = path.match(/(?:^|\/)tasks?\/([^/]+)/)
  if (taskMatch) return { tab: 'tasks', entityId: taskMatch[1] }
  if (/^\/?notes?\/study\/?$/.test(path) || ((path === 'notes' || path === '/notes') && parsed.searchParams.has('study'))) return { tab: 'notes', entityId: STUDY_TARGET }
  const noteMatch = path.match(/(?:^|\/)notes?\/([^/]+)/)
  if (noteMatch) return { tab: 'notes', entityId: noteMatch[1] }
  const queryNoteId = parsed.searchParams.get('id')?.trim()
  if ((path === 'notes' || path === '/notes') && queryNoteId) return { tab: 'notes', entityId: queryNoteId }
  const contactMatch = path.match(/(?:^|\/)contacts?\/([^/]+)/)
  if (contactMatch) return { tab: 'contacts', entityId: contactMatch[1] }
  const invitationMatch = path.match(/(?:^|\/)invitations?\/([^/]+)/)
  if (invitationMatch) return { tab: 'assistant', entityId: invitationMatch[1] }
  const agentMessageMatch = path.match(/(?:^|\/)agent\/messages?\/([^/]+)/)
  if (agentMessageMatch) return { tab: 'contacts', entityId: agentMessageMatch[1] }
  // Pairing links: scholarcal://pair/{code} or /pair/{code}
  const pairMatch = path.match(/(?:^|\/)pair\/([^/]+)/)
  if (pairMatch) return { tab: 'contacts', entityId: `pair:${pairMatch[1]}` }
  // ORG-002: an organization invitation push (scholarcal://settings/organizations).
  // The phone has no Organizations screen yet, so open Settings with a pointer.
  if (/^\/?settings\/organizations\/?$/.test(path)) return { tab: 'settings', notice: ORGANIZATION_INVITE_NOTICE }
  if (path.includes('oauth/')) {
    const status = parsed.searchParams.get('status')
    return { tab: 'settings', notice: status === 'connected' ? 'Integration connected.' : 'Integration connection finished.' }
  }
  return null
}

/** ORG-002: shown when an organization invitation push is tapped. */
export const ORGANIZATION_INVITE_NOTICE = 'Organization invitation: accept or decline it on scholarcal.com in Settings > Organizations.'

/** Longest assistant prefill a shortcut may pass (it is only a draft). */
export const MAX_COMPOSE_TEXT = 1000

function actionLink(host: string, pathname: string, params: URLSearchParams): DeepLinkTarget | null {
  if (pathname && pathname !== '/') return null
  switch (host.toLowerCase()) {
    case 'record':
      return { tab: 'meetings', action: 'record' }
    // IOS-011: the recording Live Activity. Opens Meetings, where Stop lives;
    // no action, so it can neither start nor stop a recording.
    case 'recording':
      return { tab: 'meetings' }
    case 'assistant': {
      const text = (params.get('text') ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_COMPOSE_TEXT)
      return text ? { tab: 'assistant', action: 'compose', text } : { tab: 'assistant', action: 'compose' }
    }
    case 'agenda':
      return { tab: 'calendar', action: 'agenda' }
    default:
      return null
  }
}

export function deepLinkFromPushData(data: Record<string, unknown> | undefined): DeepLinkTarget | null {
  // APNs custom fields are nested under `data`; FCM already provides a flat map.
  if (data?.data && typeof data.data === 'object') data = { ...data, ...(data.data as Record<string, unknown>) }
  const linkCandidates = [data?.deep_link, data?.url]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
  for (const candidate of linkCandidates) {
    const target = parseDeepLink(candidate)
    if (target) return target
  }

  if (typeof data?.event_id === 'string') return { tab: 'calendar', entityId: data.event_id }
  if (typeof data?.task_id === 'string') return { tab: 'tasks', entityId: data.task_id }

  if (typeof data?.agent_message_id === 'string') return { tab: 'contacts', entityId: data.agent_message_id }
  if (typeof data?.invitation_id === 'string' || typeof data?.negotiation_id === 'string') return { tab: 'assistant', entityId: String(data.invitation_id ?? data.negotiation_id) }
  const contactId = [
    data?.request_id,
    data?.contact_request_id,
    data?.connection_id,
    data?.invitation_id,
  ].find((value): value is string => typeof value === 'string' && value.length > 0)

  return contactId ? { tab: 'contacts', entityId: contactId } : null
}

export function pushDetail(alert: { title?: string; body?: string; data?: Record<string, unknown> }) {
  const nested = alert.data?.data
  const data = nested && typeof nested === 'object' ? nested as Record<string, unknown> : alert.data
  const description = typeof data?.description === 'string' ? data.description : ''
  return {
    title: alert.title || 'ScholarCal',
    body: [alert.body, description !== alert.body && description].filter(Boolean).join('\n\n'),
  }
}
