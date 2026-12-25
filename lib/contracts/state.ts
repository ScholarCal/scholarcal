import { z } from 'zod'
import { schedule } from './schedule'
import { ContractError, normalize, termsHash, termsInput, text, type Terms } from './terms'

export const uuid = z.string().uuid()
export const states = z.enum([
  'draft',
  'offered',
  'countered',
  'accepted',
  'in_progress',
  'delivered',
  'accepted_delivery',
  'cancelled',
  'expired',
  'declined',
])
export type Snapshot = {
  id: string
  sender_user_id: string
  recipient_user_id: string
  contract_request_id: string
  scheduled_for?: string | null
  dispatch_held?: boolean
  deadline_at?: string | null
  claimed_by_device_id?: string | null
  current_version: number
  revision: number
  state: z.infer<typeof states>
  expires_at: string
  delivered_at: string | null
  versions: { version: number; author_user_id: string; terms: Terms; terms_hash: string }[]
  events: { actor_user_id: string; request_id: string; kind: string }[]
  signatures: unknown[]
}
const request = { contract_request_id: uuid }
const proof = {
  owner_proof: z
    .object({ key_id: uuid, signature: text(86) })
    .strict()
    .optional(),
}
const expected = { ...request, revision: z.number().int().positive() }
const offer = { ...request, recipient_user_id: uuid, terms: termsInput }
export const send = z.object({ ...offer, ...proof }).strict()
export const draft = z.object({ ...offer, device_signature: text(86) }).strict()
export const publish = z.object({ ...expected, draft_id: uuid, ...proof }).strict()
export const scope = z.object({ ...request, pair_id: uuid, granted: z.boolean() }).strict()
export const answer = z.discriminatedUnion('action', [
  z.object({ ...expected, action: z.literal('accept'), schedule: schedule.optional(), ...proof, reply: text(1000).optional() }).strict(),
  z.object({ ...expected, action: z.literal('counter'), ...proof, terms: termsInput }).strict(),
  z.object({ ...expected, action: z.literal('decline'), reply: text(1000).optional() }).strict(),
])
export const cancel = z.object({ ...expected, reason: text(4000).optional() }).strict()
export const confirm = z.discriminatedUnion('decision', [
  z.object({ ...expected, decision: z.literal('received') }).strict(),
  z.object({ ...expected, decision: z.literal('not_what_i_asked'), question: text(4000) }).strict(),
])
export const report = z
  .object({ ...expected, kind: z.enum(['progress', 'question', 'deliver']), body: text(4000) })
  .strict()

export function due(c: Snapshot, now: number) {
  if (['draft', 'offered', 'countered'].includes(c.state) && Date.parse(c.expires_at) <= now) return 'expired'
  if (c.state === 'delivered' && c.delivered_at && Date.parse(c.delivered_at) + 72 * 3600000 <= now)
    return 'accepted_delivery'
  return null
}

type Command = z.infer<typeof publish | typeof answer | typeof cancel | typeof confirm | typeof report>
export function transition(c: Snapshot, user: string, cmd: Command, now: number) {
  const sender = user === c.sender_user_id
  const recipient = user === c.recipient_user_id
  const pending = c.state === 'offered' || c.state === 'countered'
  const working = c.state === 'accepted' || c.state === 'in_progress'
  const current = c.versions[c.current_version - 1]
  if (!sender && (!recipient || c.state === 'draft')) throw new ContractError('NOT_FOUND', 404)
  if (cmd.revision !== c.revision || due(c, now)) throw new ContractError('STALE_CONTRACT', 409)
  const change = (kind: string, state: Snapshot['state'], body?: string, terms?: Terms) => ({
    kind,
    state,
    body,
    terms,
    version: c.current_version + (terms ? 1 : 0),
    terms_hash: terms ? termsHash(terms) : current.terms_hash,
  })
  if ('draft_id' in cmd) {
    if (sender && c.state === 'draft' && cmd.draft_id === c.id) return change('offer', 'offered')
  } else if ('action' in cmd) {
    if (!pending || current.author_user_id === user) throw new ContractError('NOT_YOUR_TURN', 403)
    if (cmd.action === 'counter') {
      if (c.current_version >= 11) throw new ContractError('COUNTER_LIMIT', 429)
      const terms = normalize(cmd.terms, now, current.terms, recipient)
      return change('counter', 'countered', terms.reply ?? undefined, terms)
    }
    return change(cmd.action, cmd.action === 'accept' ? 'accepted' : 'declined', cmd.reply)
  } else if ('decision' in cmd) {
    if (sender && c.state === 'delivered')
      return cmd.decision === 'received'
        ? change('confirm', 'accepted_delivery')
        : change('question', 'in_progress', cmd.question)
  } else if ('kind' in cmd) {
    // The locked RPC binds recipient reports to the winning machine.
    if (!recipient && cmd.kind !== 'question') throw new ContractError('RECIPIENT_ONLY', 403)
    if (working) {
      if (
        cmd.kind === 'deliver' &&
        current.terms.return_method === 'link' &&
        !/^https?:\/\/[^\s]+$/i.test(cmd.body)
      )
        throw new ContractError('LINK_REQUIRED')
      return change(
        cmd.kind,
        cmd.kind === 'deliver' ? 'delivered' : cmd.kind === 'progress' ? 'in_progress' : c.state,
        cmd.body
      )
    }
  } else if (pending || working || c.state === 'draft' || c.state === 'delivered') {
    if (!pending && c.state !== 'draft' && !cmd.reason) throw new ContractError('REASON_REQUIRED')
    return change('cancel', 'cancelled', cmd.reason)
  }
  throw new ContractError('INVALID_TRANSITION', 409)
}
