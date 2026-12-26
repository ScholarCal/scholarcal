import { createHash } from 'node:crypto'
import { verifyBytes } from '@/lib/claw/keys'
import { rewardInput, signingBytes, termsHash } from '../terms'
import type { Snapshot } from '../state'
import type { EscrowStatus } from './reader'
import type { EscrowAction } from './wallet'
import type { Hex } from 'viem'

export type Agreement = Snapshot & { accepted_version: number | null }

// contract_read returns insert-only records from the owner-scoped RPC. Never accept
// a client-provided terms digest, delivery body, job ID, payout address or amount.
export function agreement(c: Agreement) {
  const version = c.versions[c.current_version - 1]
  const reward = rewardInput.safeParse(version?.terms.reward)
  if (
    !reward.success ||
    c.accepted_version !== c.current_version ||
    version.version !== c.current_version ||
    reward.data.request_id !== c.contract_request_id ||
    termsHash(version.terms) !== version.terms_hash
  )
    return null
  const bytes = signingBytes(
    c.contract_request_id,
    c.sender_user_id,
    c.recipient_user_id,
    c.current_version,
    version.terms_hash
  )
  for (const user of [c.sender_user_id, c.recipient_user_id]) {
    const valid = c.signatures.some(
      (s: any) =>
        s.kind === 'owner' &&
        s.signer_user_id === user &&
        s.version === c.current_version &&
        s.terms_hash === version.terms_hash &&
        verifyBytes(bytes, s.signature, s.public_key)
    )
    if (!valid) return null
  }
  const last: { body?: string; actor_user_id: string } | undefined = [...c.events]
    .reverse()
    .find((e) => e.kind === 'deliver')
  const digest: Hex | null =
    last?.body && last.actor_user_id === c.recipient_user_id
      ? `0x${createHash('sha256').update(last.body, 'utf8').digest('hex')}`
      : null
  return { reward: reward.data, terms: `0x${version.terms_hash}` as Hex, digest }
}

export function actions(c: Agreement, user: string, chain: EscrowStatus, hasReport: boolean): EscrowAction[] {
  const sender = user === c.sender_user_id
  if (!sender && user !== c.recipient_user_id) return []
  if (chain.status === 'unfunded' || chain.status === 'reverted')
    return sender && ['accepted', 'in_progress', 'delivered'].includes(c.state) ? ['fund'] : []
  if (!hasReport) return []
  const closed = c.state === 'accepted_delivery'
  if (chain.status === 'funded') return !sender && (c.state === 'delivered' || closed) ? ['deliver'] : []
  if (chain.status !== 'delivered') return []
  if (chain.due) return ['autoRelease']
  if (!sender) return []
  const allowed: EscrowAction[] = []
  if (closed) allowed.push('release')
  if (!chain.received && (closed || c.state === 'delivered')) allowed.push('receipt')
  allowed.push('dispute')
  return allowed
}
