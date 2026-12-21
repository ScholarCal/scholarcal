import { describe, expect, it } from 'vitest'
import { findFreeWindows } from '@/lib/scheduling/freeWindows'
import { isOwnerCommitment, scopeOwnerCommitmentRead } from './ownerCommitments'

// AST-010: another member's event on a shared calendar is not the owner's commitment.
describe('owner commitments (AST-010)', () => {
  const owner = 'user-ethan'
  const timezone = 'America/New_York'
  const now = new Date('2026-11-23T19:35:00Z')
  const events = [
    { user_id: owner, start_time: '2026-11-23T22:00:00Z', end_time: '2026-11-23T23:00:00Z' }, // mine, 5-6 PM
    { user_id: 'user-hanna', start_time: '2026-11-24T00:00:00Z', end_time: '2026-11-24T02:00:00Z' }, // hers, 7-9 PM
  ]

  it('counts only events the owner owns', () => {
    expect(events.map((event) => isOwnerCommitment(event, owner))).toEqual([true, false])
  })

  it('leaves the owner free during another member\'s shared event', () => {
    const mine = events.filter((event) => isOwnerCommitment(event, owner))
    const windows = findFreeWindows(mine, { timezone, now })
    const evening = windows.find((window) => window.start === '2026-11-23T23:00:00.000Z')
    expect(evening?.end).toBe('2026-11-24T02:00:00.000Z') // free straight through 6-9 PM
  })

  it('scopes the read to the owner, never to shared calendar membership', () => {
    const calls: Array<[string, string]> = []
    const query = { or(filter: string) { calls.push(["or", filter]); return this }, eq(column: string, value: string) { calls.push([column, value]); return this } }
    expect(scopeOwnerCommitmentRead(query, owner)).toBe(query)
    expect(calls).toEqual([['user_id', owner], ['or', 'status.is.null,status.not.in.(canceled,cancelled)']])
  })
})
