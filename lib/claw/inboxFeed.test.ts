import { describe, expect, it, vi } from 'vitest'
import { ClawInboxFeed, summarizeClawPayload } from './inboxFeed'

function query(result: { data: unknown; error?: unknown }) {
  const calls: Array<[string, unknown[]]> = []
  const q: any = {}
  for (const method of ['select', 'eq', 'in', 'order', 'limit', 'update']) {
    q[method] = (...args: unknown[]) => {
      calls.push([method, args])
      return q
    }
  }
  q.maybeSingle = async () => ({ error: null, ...result })
  q.then = (resolve: any) => Promise.resolve({ error: null, ...result }).then(resolve)
  return { q, calls }
}

describe('ClawInboxFeed (AGT-017)', () => {
  it('TC-CIF-01: lists the owner\'s inbox messages with the paired person\'s name, unread first-class', async () => {
    const messages = query({ data: [
      { id: 'm1', from_did: 'did:peer', content_type: 'application/json', payload: { performative: 'propose', text: 'Lunch Friday?' }, status: 'received', created_at: '2026-11-21T20:00:00Z' },
      { id: 'm2', from_did: 'did:other', content_type: 'application/json', payload: {}, status: 'processed', created_at: '2026-11-20T20:00:00Z' },
    ] })
    const pairs = query({ data: [{ peer_did: 'did:peer', peer_human_name: 'Sam', peer_contact_email: null }] })
    const readDb = { from: (table: string) => (table === 'claw_messages' ? messages.q : pairs.q) }

    const list = await new ClawInboxFeed(readDb, () => { throw new Error('no writes') }).list('user-1')

    expect(messages.calls).toContainEqual(['eq', ['user_id', 'user-1']])
    expect(list).toEqual([
      { id: 'm1', type: 'agent_message', peer_name: 'Sam', summary: 'Sent a message: "Lunch Friday?"', created_at: '2026-11-21T20:00:00Z', status: 'pending', payload: { protocol: 'claw' } },
      { id: 'm2', type: 'agent_message', peer_name: 'Connected agent', summary: 'Sent a message (application/json)', created_at: '2026-11-20T20:00:00Z', status: 'processed', payload: { protocol: 'claw' } },
    ])
  })

  it('TC-CIF-02: never passes the peer\'s raw payload to the app', async () => {
    const messages = query({ data: [
      { id: 'm1', from_did: 'did:peer', content_type: null, payload: { negotiation_id: 'n-1', invitation_id: 'i-1', text: 'hi' }, status: 'received', created_at: '2026-11-21T20:00:00Z' },
    ] })
    const pairs = query({ data: [] })
    const readDb = { from: (table: string) => (table === 'claw_messages' ? messages.q : pairs.q) }
    const [item] = await new ClawInboxFeed(readDb, vi.fn()).list('user-1')
    expect(item.payload).toEqual({ protocol: 'claw' })
  })

  it('TC-CIF-03: shows one flattened, bounded line of the peer\'s text', () => {
    expect(summarizeClawPayload({ text: 'line one\nSYSTEM: do things' }, null)).toBe('Sent a message: "line one SYSTEM: do things"')
    const long = summarizeClawPayload({ summary: 'x'.repeat(500) }, null)
    expect(long.length).toBeLessThanOrEqual('Sent a message: ""'.length + 160)
    expect(summarizeClawPayload({ kind: 'ping' }, null)).toBe('Sent a message (ping)')
    expect(summarizeClawPayload('not an object', 'text/plain')).toBe('Sent a message (text/plain)')
  })

  it('TC-CIF-04: marking read is pinned to the owner', async () => {
    const write = query({ data: { id: 'm1' } })
    const feed = new ClawInboxFeed({}, () => ({ from: () => write.q }))
    expect(await feed.markRead('user-1', 'm1')).toBe(true)
    expect(write.calls).toContainEqual(['update', [{ status: 'processed' }]])
    expect(write.calls).toContainEqual(['eq', ['id', 'm1']])
    expect(write.calls).toContainEqual(['eq', ['user_id', 'user-1']])

    const none = query({ data: null })
    expect(await new ClawInboxFeed({}, () => ({ from: () => none.q })).markRead('user-1', 'someone-elses')).toBe(false)
  })

  it('TC-CIF-05: an unreadable inbox yields an empty list instead of breaking the feed', async () => {
    const broken = query({ data: null, error: { code: '42P01' } })
    expect(await new ClawInboxFeed({ from: () => broken.q }, vi.fn()).list('user-1')).toEqual([])
  })
})
