import { z } from 'zod'
import { DEVICE_JOB_PUSH_BODY_MAX } from './jobNotifications'
import { replyText } from './replyText'

const titles = {
  start: 'Your agent started a contract',
  question: 'Your agent asked a question',
  deliver: 'Your agent delivered a contract',
  busy: 'Your agent is busy',
  missed: 'Contract deadline passed before pickup',
}

export const contractNotice = z.object({
  id: z.string().uuid(),
  kind: z.enum(['start', 'question', 'deliver', 'busy', 'missed']),
  revision: z.number().int().positive(),
  current: z.string().max(100).optional(),
}).strict()

type Contract = {
  id: string
  recipient_user_id: string
  claimed_by_device_id: string | null
  current_version: number
  state: string
  revision: number
  deadline_at: string | null
  scheduled_for: string | null
  dispatch_held: boolean
  versions: { terms: { task: string } }[]
  events: { kind: string; revision: number; actor_device_id: string | null }[]
}

function plainTitle(text: string | undefined, fallback: string) {
  const line = text?.split(/\r?\n/, 1)[0]?.trim()
  if (!line || /[<>{}]|^SCHOLARCAL-/i.test(line)) return fallback
  return replyText(line, true).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 80) || fallback
}

// Use the same agent_message queue and push preference/quiet-hour checks as
// device jobs. Only the authenticated recipient can notify their own devices.
export function contractNoticeRows(
  c: Contract, device: { id: string; user_id: string }, input: z.infer<typeof contractNotice>, now: Date
) {
  const { id, kind, revision } = input
  if (c.id !== id || c.recipient_user_id !== device.user_id || revision > c.revision) return []
  if (kind === 'busy' || kind === 'missed') {
    if (c.revision !== revision || c.dispatch_held || !['accepted', 'in_progress'].includes(c.state)) return []
    if (c.claimed_by_device_id && c.claimed_by_device_id !== device.id) return []
    if (kind === 'busy' && (!c.scheduled_for || Date.parse(c.scheduled_for) > now.getTime())) return []
    if (kind === 'missed' && (!c.deadline_at || Date.parse(c.deadline_at) > now.getTime())) return []
  } else {
    const event = c.events.find(e => e.actor_device_id === device.id && e.kind === (kind === 'start' ? 'claim' : kind)
      && (kind === 'start' ? e.revision <= revision : e.revision === revision))
    if (!event || c.claimed_by_device_id !== device.id) return []
  }
  const job = plainTitle(c.versions[c.current_version - 1].terms.task, 'Contract')
  const body = kind === 'busy' ? job + ' · Starting when ' + plainTitle(input.current, 'the current job') + ' finishes' : job
  const at = now.toISOString()
  return ['in_app', 'push'].map(channel => ({
    user_id: device.user_id, entity_id: id, entity_type: 'agent_message', channel,
    status: 'pending', scheduled_for: at, next_attempt_at: at,
    title: titles[kind], body: body.slice(0, DEVICE_JOB_PUSH_BODY_MAX),
    payload: { kind: 'contract_update', contract_id: id, event: kind, revision: String(revision),
      deep_link: 'scholarcal://contracts/' + id, url: '/dashboard?contract=' + id },
    idempotency_key: ['contract-dispatch', id, kind, kind === 'busy' ? c.scheduled_for : kind === 'missed' ? c.deadline_at : kind === 'start' ? device.id : revision, channel].join(':'),
  }))
}
