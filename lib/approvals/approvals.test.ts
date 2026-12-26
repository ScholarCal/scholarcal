import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applePushPayload, pushPresentation } from '../../supabase/functions/_shared/pushPresentation'
import { APPROVAL_RATE } from './approvals'
import { approvalPush } from './approvalPush'
import { memoryApprovalDesk } from './memoryApprovalStores'

const t0 = new Date('2026-11-22T01:00:00Z')
const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000)
const mac = { id: '11111111-1111-4111-8111-000000000001', user_id: 'owner-1', name: 'MacBook Air' }
const REQ = '22222222-2222-4222-8222-000000000001'

describe('approvals the owner answers with one tap (DEV-032..036)', () => {
  it('TC-DEV-032-01: an agent asks, the owner is notified once, and the request waits', async () => {
    const { desk, asked } = memoryApprovalDesk([mac])
    const made = await desk.request({ userId: 'owner-1', device: mac, conversationLabel: 'claude-9b1e0a' }, { action: '  Deploy ramwarden.com\n to production ', detail: 'vercel deploy --prod', requestId: REQ }, t0)
    if (!made.ok) throw new Error(made.message)
    expect(made.value).toMatchObject({ created: true, approval: { status: 'pending', action: 'Deploy ramwarden.com to production', detail: 'vercel deploy --prod', requested_by: { name: 'MacBook Air', conversation_label: 'claude-9b1e0a' } } })
    expect(asked).toHaveLength(1)
    expect(await desk.pending('owner-1', later(1))).toHaveLength(1)
    expect(await desk.pending('owner-2', later(1))).toEqual([])
  })

  it('TC-DEV-033-01: a retried request asks once; the same id can never carry different text; requests are limited', async () => {
    const { desk, asked } = memoryApprovalDesk([mac])
    const first = await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy', requestId: REQ }, t0)
    const again = await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy', requestId: REQ }, later(1))
    expect(again).toMatchObject({ ok: true, value: { created: false } })
    expect((again as any).value.approval.id).toBe((first as any).value.approval.id)
    expect(asked).toHaveLength(1)
    expect(await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy and delete the database', requestId: REQ }, later(2))).toMatchObject({ ok: false, error: 'REQUEST_ID_IN_USE' })
    expect(await desk.request({ userId: 'owner-1', device: null }, { action: '' }, t0)).toMatchObject({ ok: false, error: 'INVALID_ACTION' })
    expect(await desk.request({ userId: 'owner-1', device: null }, { action: 'x'.repeat(161) }, t0)).toMatchObject({ ok: false, error: 'INVALID_ACTION' })
    expect(await desk.request({ userId: 'owner-1', device: null }, { action: 'ok', detail: 'x'.repeat(2001) }, t0)).toMatchObject({ ok: false, error: 'INVALID_DETAIL' })
    for (let i = 1; i < APPROVAL_RATE.limit; i++) expect((await desk.request({ userId: 'owner-1', device: null }, { action: `Step ${i}` }, later(3))).ok).toBe(true)
    expect(await desk.request({ userId: 'owner-1', device: null }, { action: 'One too many' }, later(4))).toMatchObject({ ok: false, error: 'RATE_LIMITED' })
    expect((await desk.request({ userId: 'owner-1', device: null }, { action: 'Next hour' }, later(64))).ok).toBe(true)
  })

  it('TC-DEV-034-01: the owner answers once; the first answer stands; other owners cannot answer', async () => {
    const { desk } = memoryApprovalDesk([mac])
    const made = await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy' }, t0)
    const id = (made as any).value.approval.id as string
    expect(await desk.decide('owner-2', id, { decision: 'approve' }, later(1))).toMatchObject({ ok: false, status: 404 })
    expect(await desk.decide('owner-1', id, { decision: 'yes' }, later(1))).toMatchObject({ ok: false, error: 'INVALID_DECISION' })
    expect(await desk.decide('owner-1', id, { decision: 'approve', via: 'ios' }, later(2))).toMatchObject({ ok: true, value: { status: 'approved', decided_at: later(2).toISOString() } })
    expect(await desk.decide('owner-1', id, { decision: 'decline' }, later(3))).toMatchObject({ ok: false, error: 'ALREADY_ANSWERED' })
    expect(await desk.pending('owner-1', later(3))).toEqual([])
  })

  it('TC-DEV-035-01: any of the owner\'s agents reads the answer with the exact text it covers; it ends after a day', async () => {
    const { desk } = memoryApprovalDesk([mac])
    const made = await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy ramwarden.com to production', detail: 'from /tmp/rw-deploy' }, t0)
    const id = (made as any).value.approval.id as string
    expect(await desk.get('owner-1', id, later(1))).toMatchObject({ ok: true, value: { status: 'pending' } })
    await desk.decide('owner-1', id, { decision: 'approve' }, later(2))
    expect(await desk.get('owner-1', id, later(3))).toMatchObject({ ok: true, value: { status: 'approved', action: 'Deploy ramwarden.com to production', detail: 'from /tmp/rw-deploy' } })
    expect(await desk.get('owner-2', id, later(3))).toMatchObject({ ok: false, status: 404 })
    expect(await desk.get('owner-1', 'not-an-id', later(3))).toMatchObject({ ok: false, status: 404 })
    // A day-old yes is not a yes any more.
    expect(await desk.get('owner-1', id, later(24 * 60 + 1))).toMatchObject({ ok: true, value: { status: 'expired' } })
  })

  it('TC-DEV-035-02: an unanswered request expires and can no longer be answered; a declined one stays declined', async () => {
    const { desk } = memoryApprovalDesk([mac])
    const a = (await desk.request({ userId: 'owner-1', device: mac }, { action: 'A' }, t0) as any).value.approval.id
    const b = (await desk.request({ userId: 'owner-1', device: mac }, { action: 'B' }, t0) as any).value.approval.id
    await desk.decide('owner-1', b, { decision: 'decline' }, later(1))
    const dayLater = later(24 * 60 + 1)
    expect(await desk.decide('owner-1', a, { decision: 'approve' }, dayLater)).toMatchObject({ ok: false, error: 'EXPIRED' })
    expect(await desk.pending('owner-1', dayLater)).toEqual([])
    expect(await desk.get('owner-1', b, dayLater)).toMatchObject({ ok: true, value: { status: 'declined' } })
  })

  it('TC-DEV-040-API-01: a request can ask for a shorter life, and the machine that asked can take it back; then it cannot be answered', async () => {
    const { desk } = memoryApprovalDesk([mac])
    const legion = { id: '11111111-1111-4111-8111-000000000002', user_id: 'owner-1', name: 'Legion' }
    const ask = async (action: string, extra: Record<string, unknown> = {}) => (await desk.request({ userId: 'owner-1', device: mac }, { action, ...extra }, t0) as any)
    // Ten minutes, not a day.
    const short = (await ask('Short', { expiresInSeconds: 600 })).value.approval
    expect(short.expires_at).toBe(later(10).toISOString())
    expect(await desk.decide('owner-1', short.id, { decision: 'approve' }, later(11))).toMatchObject({ ok: false, error: 'EXPIRED' })
    for (const bad of [30, 600.5, '600', 24 * 3600 + 1]) expect(await ask('Bad', { expiresInSeconds: bad })).toMatchObject({ ok: false, error: 'INVALID_EXPIRY' })
    // Taken back by the machine that asked, and by no one else.
    const id = (await ask('Restart the service')).value.approval.id
    expect(await desk.withdraw({ userId: 'owner-1', device: legion }, id, later(1))).toMatchObject({ ok: false, error: 'NOT_YOUR_REQUEST' })
    expect(await desk.withdraw({ userId: 'owner-1', device: null }, id, later(1))).toMatchObject({ ok: false, error: 'NOT_YOUR_REQUEST' })
    expect(await desk.withdraw({ userId: 'owner-2', device: mac }, id, later(1))).toMatchObject({ ok: false, status: 404 })
    expect(await desk.withdraw({ userId: 'owner-1', device: mac }, id, later(1))).toMatchObject({ ok: true, value: { status: 'expired' } })
    expect((await desk.pending('owner-1', later(1))).map((a) => a.id)).not.toContain(id)
    expect(await desk.decide('owner-1', id, { decision: 'approve' }, later(2))).toMatchObject({ ok: false, status: 410, error: 'EXPIRED' })
    expect(await desk.get('owner-1', id, later(2))).toMatchObject({ ok: true, value: { status: 'expired' } })
    // An answer already given is not undone.
    const answered = (await ask('Answered')).value.approval.id
    await desk.decide('owner-1', answered, { decision: 'approve' }, later(1))
    expect(await desk.withdraw({ userId: 'owner-1', device: mac }, answered, later(2))).toMatchObject({ ok: true, value: { status: 'approved' } })
  })

  it('TC-DEV-036-01: the push is time-sensitive, carries the Approve/Decline category, and leaves when the request expires', async () => {
    const { desk } = memoryApprovalDesk([mac])
    const approval = (await desk.request({ userId: 'owner-1', device: mac }, { action: 'Deploy ramwarden.com to production', detail: 'x'.repeat(400) }, t0) as any).value.approval
    const push = approvalPush(approval)
    expect(push.title).toBe('MacBook Air asks to go ahead')
    expect(push.body.startsWith('Deploy ramwarden.com to production\n')).toBe(true)
    expect(push.body.length).toBeLessThan(340)
    // DEV-043: the hidden buttons are named on the notification itself.
    expect(push.body.endsWith('\nHold or swipe down for Approve / Decline')).toBe(true)
    expect(push.data).toMatchObject({ kind: 'agent_approval', approval_id: approval.id, deep_link: `scholarcal://approvals/${approval.id}` })
    // The detail was cut short, so the buttons must not answer (the app shows it all).
    expect(push.data?.whole_text).toBe('0')
    const short = (await desk.request({ userId: 'owner-1', device: mac }, { action: 'Send the weekly report', detail: 'To the team list' }, t0) as any).value.approval
    expect(approvalPush(short).data?.whole_text).toBe('1')
    expect(approvalPush(short).body).toBe('Send the weekly report\nTo the team list\nHold or swipe down for Approve / Decline')
    const apple = applePushPayload(push as any, t0.getTime())
    expect(apple.aps).toMatchObject({ 'interruption-level': 'time-sensitive', category: 'SCHOLARCAL_APPROVAL', 'thread-id': `scholarcal:${approval.id}` })
    expect(pushPresentation(push.data, t0.getTime()).ttl).toBe(86400)
    // A proposal never gets an agent approval's buttons, even without a time.
    expect(applePushPayload({ title: 'x', body: 'y', data: { kind: 'a2a_meeting_proposal' } }).aps.category).toBe('SCHOLARCAL_PROPOSAL')
  })

  it('TC-DEV-MIG-03: agent_approvals is additive, service-role only, and unique per owner and request id', () => {
    const sql = readFileSync(join(__dirname, '../../supabase/migrations/20261122010000_agent_approvals.sql'), 'utf8')
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.agent_approvals/)
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS agent_approvals_owner_request_idx\s+ON public\.agent_approvals \(user_id, request_id\)/)
    expect(sql).toContain('ALTER TABLE public.agent_approvals ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('REVOKE ALL ON TABLE public.agent_approvals FROM PUBLIC, anon, authenticated')
    expect(sql.replace(/^--.*$/gm, '')).not.toMatch(/DROP /)
    // The answer route takes the owner's session and never an API key.
    const route = readFileSync(join(__dirname, '../../app/api/approvals/[id]/route.ts'), 'utf8')
    expect(route).toContain('authenticateRequest(request)')
    expect(route).not.toMatch(/apiKeyScope|validateApiKeyFromHeader/)
  })

  it('TC-DEV-039-01: the computer shows the oldest request not set aside, sends the answer with the owner\'s session, and tells sent from gone from failed', async () => {
    const { approvalToShow, loadWaitingApprovals, sendApprovalAnswer } = await import('./approvalClient')
    const list = [{ id: 'a' }, { id: 'b' }]
    expect(approvalToShow(list, new Set())).toEqual({ id: 'a' })
    expect(approvalToShow(list, new Set(['a']))).toEqual({ id: 'b' })
    expect(approvalToShow(list, new Set(['a', 'b']))).toBeUndefined()
    const calls: Array<[string, RequestInit | undefined]> = []
    const answering = (status: number, body: unknown = {}) => async (url: string, init?: RequestInit) => { calls.push([url, init]); return new Response(JSON.stringify(body), { status }) }
    expect(await loadWaitingApprovals(answering(200, { approvals: [{ id: 'a' }] }))).toEqual([{ id: 'a' }])
    expect(calls[0]).toEqual(['/api/approvals', { credentials: 'include', cache: 'no-store' }])
    // Signed out: nothing to show. A server hiccup: keep what is on screen.
    expect(await loadWaitingApprovals(answering(401))).toEqual([])
    expect(await loadWaitingApprovals(answering(503))).toBeNull()
    expect(await loadWaitingApprovals(async () => { throw new Error('offline') })).toBeNull()
    expect(await sendApprovalAnswer(answering(200), 'a b', 'approve')).toBe('sent')
    const [url, init] = calls[calls.length - 1]
    expect(url).toBe('/api/approvals/a%20b')
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: JSON.stringify({ decision: 'approve', via: 'web' }) })
    expect(await sendApprovalAnswer(answering(409), 'a', 'decline')).toBe('gone')
    expect(await sendApprovalAnswer(answering(410), 'a', 'decline')).toBe('gone')
    expect(await sendApprovalAnswer(answering(500), 'a', 'decline')).toBe('failed')
    expect(await sendApprovalAnswer(async () => { throw new Error('offline') }, 'a', 'approve')).toBe('failed')
  })
})
