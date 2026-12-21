/**
 * Which events take up the owner's time.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-010. The assistant can read every
 * shared calendar the owner belongs to, but an event another member put there
 * is that member's plan, not the owner's commitment. Only events the owner
 * owns (on Personal or on a shared calendar) reduce the owner's free time.
 *
 * Pure predicate plus the matching query scope, so the read and any in-memory
 * check give the same answer.
 */

import { ACTIVE_EVENT_FILTER } from './relevantEvents'

export type OwnedEvent = { user_id: string }

export function isOwnerCommitment(event: OwnedEvent, ownerUserId: string): boolean {
  return event.user_id === ownerUserId
}

/** Narrows a `user_events` read to the owner's own commitments. */
export function scopeOwnerCommitmentRead<Query extends { or(filter: string): Query; eq(column: string, value: string): Query }>(
  query: Query,
  ownerUserId: string,
): Query {
  return query.eq('user_id', ownerUserId).or(ACTIVE_EVENT_FILTER)
}
