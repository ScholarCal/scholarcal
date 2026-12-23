import { NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ids, seedOrgDb } from '@/lib/organizations/assignmentsTestSeed'
import type { FakeOrgDb } from '@/lib/organizations/assignmentsFakeDb'

vi.mock('@/lib/publicApi/agentAuth', () => ({ authenticateAgentKey: vi.fn() }))

import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { GET as listMine, PATCH as setMine } from './route'
import { DELETE as unassign, GET as listEvent, POST as assign } from '../events/[eventId]/assignments/route'
import { GET as getWork, POST as setWork } from '../events/[eventId]/work/route'

let db: FakeOrgDb
let scopesGranted: string[]

function as(userId: string) {
  vi.mocked(authenticateAgentKey).mockImplementation(async (_request, scope) => (
    scopesGranted.includes(scope)
      ? { ok: true, principal: { db: db as never, userId, scopes: scopesGranted } }
      : { ok: false, response: NextResponse.json({ error: `Insufficient scopes: ${scope} required` }, { status: 403 }) }
  ))
}

const params = (eventId: string) => ({ params: Promise.resolve({ eventId }) })
const json = (url: string, method: string, body?: unknown) => new Request(url, {
  method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk_test' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const base = 'http://localhost/api/public/v1'

beforeEach(() => {
  db = seedOrgDb()
  scopesGranted = ['agent:read', 'agent:write']
  vi.mocked(authenticateAgentKey).mockReset()
})

describe('ORG-010 public assignment and work routes', () => {
  it('TC-ORG-010-11: the agent flow: assign a reviewer waiting on the job, mark the job done with PR links, reviewer is readied', async () => {
    as(ids.ethan)
    const created = await assign(json(`${base}/events/${ids.review}/assignments`, 'POST', {
      assignee: 'fran@example.com', instructions: 'Review the PRs and comments', depends_on_event_id: ids.job,
    }), params(ids.review))
    expect(created.status).toBe(201)
    expect((await created.json()).data.status).toBe('waiting')

    const done = await setWork(json(`${base}/events/${ids.job}/work`, 'POST', {
      status: 'done', summary: 'Done', links: ['https://github.com/o/r/pull/1'], job_ref: 'codex-42',
    }), params(ids.job))
    expect(done.status).toBe(200)
    expect((await done.json()).readied).toBe(1)

    const listing = await listEvent(new Request(`${base}/events/${ids.review}/assignments`), params(ids.review))
    const data = (await listing.json()).data
    expect(data.assignments[0]).toMatchObject({ status: 'ready', assignee_user_id: ids.fran })
    expect(data.assignments[0].depends_on_work.links).toEqual([{ url: 'https://github.com/o/r/pull/1' }])

    as(ids.fran)
    const mine = await (await listMine(new Request(`${base}/assignments`))).json()
    expect(mine.data.map((item: { event_id: string }) => item.event_id)).toEqual([ids.review])
    const work = await (await getWork(new Request(`${base}/events/${ids.job}/work`), params(ids.job))).json()
    expect(work.data.status).toBe('done')
    const updated = await setMine(json(`${base}/assignments`, 'PATCH', { id: mine.data[0].id, status: 'in_progress' }))
    expect((await updated.json()).data.status).toBe('in_progress')
    expect(db.notifications(ids.fran).every((row) => row.channel === 'in_app' || row.channel === 'push')).toBe(true)
  })

  it('TC-ORG-010-12: writes need agent:write; reads work with agent:read', async () => {
    scopesGranted = ['agent:read']
    as(ids.ethan)
    expect((await assign(json(`${base}/events/${ids.review}/assignments`, 'POST', { assignee: ids.fran }), params(ids.review))).status).toBe(403)
    expect((await setWork(json(`${base}/events/${ids.job}/work`, 'POST', { status: 'done' }), params(ids.job))).status).toBe(403)
    expect((await unassign(new Request(`${base}/events/${ids.review}/assignments?assignment_id=${ids.job}`, { method: 'DELETE' }), params(ids.review))).status).toBe(403)
    expect((await listEvent(new Request(`${base}/events/${ids.review}/assignments`), params(ids.review))).status).toBe(200)
    expect(db.rows('event_assignments')).toHaveLength(0)
  })

  it('TC-ORG-010-13: validation and denials map to explicit codes', async () => {
    as(ids.ethan)
    const bad = await setWork(json(`${base}/events/${ids.job}/work`, 'POST', { status: 'done', links: ['javascript:alert(1)'] }), params(ids.job))
    expect([bad.status, (await bad.json()).code]).toEqual([400, 'INVALID_LINK'])
    const extra = await assign(json(`${base}/events/${ids.review}/assignments`, 'POST', { assignee: ids.fran, sneaky: true }), params(ids.review))
    expect(extra.status).toBe(400)
    const badId = await assign(json(`${base}/events/not-a-uuid/assignments`, 'POST', { assignee: ids.fran }), params('not-a-uuid'))
    expect(badId.status).toBe(400)
    const pending = await assign(json(`${base}/events/${ids.review}/assignments`, 'POST', { assignee: 'pat@example.com' }), params(ids.review))
    expect([pending.status, (await pending.json()).code]).toEqual([403, 'ASSIGNEE_INVITE_PENDING'])

    as(ids.olga)
    const outsider = await listEvent(new Request(`${base}/events/${ids.review}/assignments`), params(ids.review))
    expect(outsider.status).toBe(404)
    const outsiderWork = await setWork(json(`${base}/events/${ids.job}/work`, 'POST', { status: 'done' }), params(ids.job))
    expect(outsiderWork.status).toBe(404)
  })

  it('TC-ORG-010-14: DELETE removes an assignment for an editor', async () => {
    as(ids.ethan)
    const created = await (await assign(json(`${base}/events/${ids.review}/assignments`, 'POST', { assignee: ids.fran }), params(ids.review))).json()
    const removed = await unassign(new Request(`${base}/events/${ids.review}/assignments?assignment_id=${created.data.id}`, { method: 'DELETE' }), params(ids.review))
    expect(removed.status).toBe(200)
    expect(db.rows('event_assignments')).toHaveLength(0)
  })
})
