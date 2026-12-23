import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const mockAuth = vi.fn()
const mockResolveContact = vi.fn()
const mockInitiate = vi.fn()
type AuditRow = { id: string; occurred_at: string; user_id: string; entity_type: string; entity_id: string; event_type: string; payload: any }
const auditRows: AuditRow[] = []
let seq = 0

// In-memory audit_events with just the query shapes the route uses.
function auditBuilder() {
  const filters: Array<[string, unknown]> = []
  const match = (r: AuditRow) => filters.every(([k, v]) => (r as any)[k] === v)
  const builder: Record<string, any> = {}
  builder.select = vi.fn(() => builder)
  builder.eq = vi.fn((k: string, v: unknown) => { filters.push([k, v]); return builder })
  builder.order = vi.fn(() => builder)
  builder.then = (resolve: any, reject: any) => Promise.resolve({
    data: auditRows.filter(match).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)),
    error: null,
  }).then(resolve, reject)
  builder.insert = vi.fn((row: Omit<AuditRow, 'id' | 'occurred_at'>) => {
    seq += 1
    const stored = { ...row, id: `row-${String(seq).padStart(3, '0')}`, occurred_at: `2026-12-21T00:00:${String(seq).padStart(2, '0')}Z` }
    auditRows.push(stored)
    const chain: Record<string, any> = {}
    chain.select = () => chain
    chain.single = async () => ({ data: { id: stored.id }, error: null })
    return chain
  })
  builder.update = vi.fn((patch: Partial<AuditRow>) => {
    const chain: Record<string, any> = {}
    const f: Array<[string, unknown]> = []
    chain.eq = (k: string, v: unknown) => { f.push([k, v]); return chain }
    chain.then = (resolve: any, reject: any) => {
      for (const r of auditRows) if (f.every(([k, v]) => (r as any)[k] === v)) Object.assign(r, patch)
      return Promise.resolve({ error: null }).then(resolve, reject)
    }
    return chain
  })
  builder.delete = vi.fn(() => {
    const chain: Record<string, any> = {}
    const f: Array<[string, unknown]> = []
    chain.eq = (k: string, v: unknown) => { f.push([k, v]); return chain }
    chain.then = (resolve: any, reject: any) => {
      for (let i = auditRows.length - 1; i >= 0; i--) if (f.every(([k, v]) => (auditRows[i] as any)[k] === v)) auditRows.splice(i, 1)
      return Promise.resolve({ error: null }).then(resolve, reject)
    }
    return chain
  })
  return builder
}
const db = { from: vi.fn(() => auditBuilder()) }

vi.mock('@/lib/publicApi/agentAuth', () => ({
  authenticateAgentKey: (...args: unknown[]) => mockAuth(...args),
}))
vi.mock('@/lib/contacts/resolve', () => ({
  resolveContact: (...args: unknown[]) => mockResolveContact(...args),
}))
vi.mock('@/lib/agent/negotiator', () => ({
  NegotiationEngine: class {
    initiateMeetingNegotiation(...args: unknown[]) { return mockInitiate(...args) }
  },
}))

import { POST } from './route'

const KEY = '7c1a3b9e-2f4d-4e8a-9b6c-1d2e3f4a5b6c'

function post(body: unknown) {
  return POST(new Request('http://localhost/api/public/v1/meeting-requests', {
    method: 'POST',
    headers: { Authorization: 'Bearer sc-test', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

const valid = {
  contact: 'Fran',
  title: 'Founder review',
  duration_minutes: 60,
  preferred_dates: ['2026-12-29'],
  exact_time: '10:00',
  idempotency_key: KEY,
}

beforeEach(() => {
  vi.clearAllMocks()
  auditRows.length = 0
  seq = 0
  mockAuth.mockResolvedValue({ ok: true, principal: { db, userId: 'owner-1', keyId: 'key-1', scopes: ['agent:write'] } })
  mockResolveContact.mockResolvedValue({
    resolved: true,
    contact: { id: 'c1', name: 'Fran', email: 'fran@example.com', role: null, organization: null },
  })
  mockInitiate.mockResolvedValue({
    status: 'proposal_sent', conversationId: 'conv-1', negotiationId: 'neg-1',
    message: "Meeting proposal sent to fran@example.com's paired agent.",
  })
})

describe('POST /api/public/v1/meeting-requests (API-018)', () => {
  it('TC-API-018-01: resolves a contact name and starts the A2A negotiation for the key owner', async () => {
    const res = await post(valid)
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body).toMatchObject({ status: 'sent', negotiation_id: 'neg-1', contact: { name: 'Fran', email: 'fran@example.com' } })
    expect(mockAuth).toHaveBeenCalledWith(expect.any(Request), 'agent:write')
    expect(mockResolveContact).toHaveBeenCalledWith(db, 'owner-1', 'Fran')
    expect(mockInitiate).toHaveBeenCalledWith('owner-1', 'fran@example.com', expect.objectContaining({
      title: 'Founder review', durationMinutes: 60, preferredDates: ['2026-12-29'], exactTime: '10:00',
    }), { requireEmailConfirmation: true })
    expect(auditRows).toHaveLength(1)
    expect(auditRows[0]).toMatchObject({ user_id: 'owner-1', event_type: 'propose', entity_id: `owner-1:${KEY}`, payload: { state: 'done', receipt: { status: 'sent', negotiation_id: 'neg-1' } } })
  })

  it('TC-API-018-02: an email contact skips name lookup', async () => {
    await post({ ...valid, contact: 'fran@example.com' })
    expect(mockResolveContact).not.toHaveBeenCalled()
    expect(mockInitiate).toHaveBeenCalledWith('owner-1', 'fran@example.com', expect.any(Object), { requireEmailConfirmation: true })
  })

  it('TC-API-018-03: a retried idempotency key replays the receipt and sends nothing', async () => {
    expect((await post(valid)).status).toBe(201)
    const res = await post(valid)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'sent', negotiation_id: 'neg-1', idempotent: true })
    expect(mockInitiate).toHaveBeenCalledTimes(1)
    expect(auditRows).toHaveLength(1)
  })

  it('TC-API-018-08: two concurrent calls with one key send the contact exactly one request', async () => {
    let finish: (v: unknown) => void = () => {}
    mockInitiate.mockImplementationOnce(() => new Promise(r => { finish = r }))
    const first = post(valid)
    await vi.waitFor(() => expect(mockInitiate).toHaveBeenCalledTimes(1))
    const second = await post(valid)
    expect(second.status).toBe(409)
    expect((await second.json()).error).toBe('IN_PROGRESS')
    finish({ status: 'proposal_sent', conversationId: 'conv-1', negotiationId: 'neg-1', message: 'sent' })
    expect((await first).status).toBe(201)
    expect(mockInitiate).toHaveBeenCalledTimes(1)
    expect(auditRows).toHaveLength(1)
  })

  it('TC-API-018-04: unknown and ambiguous contacts are reported, never guessed', async () => {
    mockResolveContact.mockResolvedValueOnce({ resolved: false, reason: 'none' })
    let res = await post(valid)
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('CONTACT_NOT_FOUND')
    mockResolveContact.mockResolvedValueOnce({
      resolved: false, reason: 'many',
      candidates: [{ id: 'a', name: 'Fran A', email: 'a@x.com' }, { id: 'b', name: 'Fran B', email: 'b@x.com' }],
    })
    res = await post(valid)
    expect(res.status).toBe(409)
    expect((await res.json()).candidates).toHaveLength(2)
    expect(mockInitiate).not.toHaveBeenCalled()
  })

  it('TC-API-018-05: a non-ScholarCal target is not_sent and no email is sent', async () => {
    mockInitiate.mockResolvedValueOnce({ status: 'email_fallback_pending', conversationId: 'c', message: 'x', pendingEmail: {} })
    const res = await post({ ...valid, contact: 'stranger@example.com' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'not_sent', reason: 'NOT_ON_SCHOLARCAL' })
  })

  it('TC-API-018-06: a failed negotiation is 422 not_sent with no receipt', async () => {
    mockInitiate.mockResolvedValueOnce({ status: 'error', conversationId: 'c', message: 'No available time slots found in the requested date range.' })
    const res = await post(valid)
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ status: 'not_sent', reason: 'NEGOTIATION_FAILED' })
    expect(auditRows).toHaveLength(0)
    // The key is free again, so a retry with a new window can send.
    expect((await post({ ...valid, preferred_dates: ['2026-12-30'] })).status).toBe(201)
  })

  it('TC-API-018-07: validation and auth failures send nothing', async () => {
    expect((await post({ ...valid, preferred_dates: undefined, exact_time: undefined })).status).toBe(400)
    expect((await post({ ...valid, preferred_dates: [] })).status).toBe(400)
    expect((await post({ ...valid, exact_time: '25:00' })).status).toBe(400)
    expect((await post({ ...valid, idempotency_key: 'nope' })).status).toBe(400)
    mockAuth.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: 'x' }, { status: 403 }) })
    expect((await post(valid)).status).toBe(403)
    expect(mockInitiate).not.toHaveBeenCalled()
  })
})
