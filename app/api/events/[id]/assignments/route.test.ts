import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ids, seedOrgDb } from '@/lib/organizations/assignmentsTestSeed'
import type { FakeOrgDb } from '@/lib/organizations/assignmentsFakeDb'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))

import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { GET, POST } from './route'
import { POST as setWork } from '../work/route'
import { GET as mine, PATCH as setMine } from '../../../assignments/route'

let db: FakeOrgDb
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const post = (url: string, body: unknown) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

function signIn(userId: string | null) {
  vi.mocked(authenticateRequest).mockResolvedValue(userId ? { supabase: {} as never, user: { id: userId } as never, authMode: 'cookie' } as never : null)
}

beforeEach(() => {
  db = seedOrgDb()
  vi.mocked(createAdminClient).mockReturnValue(db as never)
})

describe('ORG-011 session assignment routes', () => {
  it('TC-ORG-011-21: signed-out requests get 401 and touch nothing', async () => {
    signIn(null)
    expect((await GET(new Request(`http://x/api/events/${ids.review}/assignments`), params(ids.review))).status).toBe(401)
    expect((await mine(new Request('http://x/api/assignments'))).status).toBe(401)
    expect(db.calls).toEqual([])
  })

  it('TC-ORG-011-22: the event detail loads assignees, work and (for editors) the member picker', async () => {
    signIn(ids.ethan)
    await POST(post(`http://x/api/events/${ids.review}/assignments`, { assignee: ids.fran, instructions: 'Look at PR comments', depends_on_event_id: ids.job }), params(ids.review))
    await setWork(post(`http://x/api/events/${ids.job}/work`, { status: 'in_progress', links: ['https://github.com/o/r/pull/7'] }), params(ids.job))
    const body = await (await GET(new Request(`http://x/api/events/${ids.review}/assignments?options=1`), params(ids.review))).json()
    expect(body.data.can_assign).toBe(true)
    expect(body.data.assignee_options.map((option: { user_id: string }) => option.user_id).sort()).toEqual([ids.ethan, ids.fran].sort())
    expect(body.data.assignments[0]).toMatchObject({ assignee_name: 'Fran Dumary', instructions: 'Look at PR comments', status: 'waiting' })
    expect(body.data.assignments[0].depends_on_work.links[0].url).toBe('https://github.com/o/r/pull/7')

    signIn(ids.vic)
    const viewer = await (await GET(new Request(`http://x/api/events/${ids.review}/assignments?options=1`), params(ids.review))).json()
    expect(viewer.data.can_assign).toBe(false)
    expect(viewer.data.assignee_options).toBeUndefined()
  })

  it('TC-ORG-011-23: "Assigned to me" and marking my own assignment', async () => {
    signIn(ids.ethan)
    await POST(post(`http://x/api/events/${ids.review}/assignments`, { assignee: ids.fran }), params(ids.review))
    signIn(ids.fran)
    const list = await (await mine(new Request('http://x/api/assignments'))).json()
    expect(list.data).toHaveLength(1)
    const declined = await setMine(new Request('http://x/api/assignments', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: list.data[0].id, status: 'declined' }) }))
    expect((await declined.json()).data.status).toBe('declined')
    expect((await (await mine(new Request('http://x/api/assignments'))).json()).data).toHaveLength(0)
  })
})
