import { beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { GET, POST } from './route'
import { GET as readNotes } from '../../public/v1/agent-notes/route'

const state = vi.hoisted(() => ({
  auth: vi.fn(), key: vi.fn(), get: vi.fn(), send: vi.fn(), save: vi.fn(), from: vi.fn(),
}))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: state.auth }))
vi.mock('@/lib/publicApi/agentAuth', () => ({ authenticateAgentKey: state.key }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: state.from }) }))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({ createDeviceMessenger: () => state }))
vi.mock('@/lib/notes/service', () => ({ createCanonicalNote: state.save }))

const jobId = '33333333-3333-4333-8333-000000000001'
const mutationId = '44444444-4444-4444-8444-000000000001'
const request = (body = {}) => new Request('https://scholarcal.com/api/devices/jobs', { method: 'POST', body: JSON.stringify(body) })
beforeEach(() => {
  vi.resetAllMocks()
  state.auth.mockResolvedValue({ user: { id: 'owner' } })
})

it('IOS-024 refuses signed-out reads and writes, malformed targets and other owners', async () => {
  state.auth.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
  expect((await GET(request())).status).toBe(401)
  expect((await POST(request())).status).toBe(401)
  expect((await POST(request({ jobId: '', note: 'x', mutationId }))).status).toBe(400)
  state.get.mockResolvedValue({ ok: false, status: 404, message: 'Missing' })
  expect((await POST(request({ jobId, note: 'x', mutationId }))).status).toBe(404)
  expect(state.send).not.toHaveBeenCalled()
  expect(state.save).not.toHaveBeenCalled()
})

it('IOS-024 saves the original machine and thread without launching work', async () => {
  state.get.mockResolvedValue({ ok: true, value: { thread_id: 'original', to: { device_id: 'mac' }, runtime: 'codex' } })
  state.save.mockResolvedValue({ idempotent: false })
  expect((await POST(request({ jobId, mutationId, note: '  Include logs  ' }))).status).toBe(201)
  expect(state.get).toHaveBeenCalledWith('owner', jobId, expect.any(Date))
  expect(state.send).not.toHaveBeenCalled()
  expect(state.save.mock.calls[0][0].input).toMatchObject({
    client_mutation_id: mutationId, source_metadata: { kind: 'agent_job_note', job_id: jobId, device_id: 'mac', thread_id: 'original' },
  })
})

it('IOS-024 saves general notes without starting a job and scopes agent reads', async () => {
  state.save.mockResolvedValue({ idempotent: false })
  expect((await POST(request({ mutationId, note: 'Prefer short replies' }))).status).toBe(201)
  expect(state.save.mock.calls[0][0]).toMatchObject({ userId: 'owner', input: {
    source_metadata: { kind: 'agent_note' }, client_mutation_id: mutationId,
    content_json: { content: [{ content: [{ text: 'Prefer short replies' }] }] },
  } })
  expect(state.send).not.toHaveBeenCalled()
  state.key.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) })
  expect((await readNotes(request())).status).toBe(403)
  expect(state.key).toHaveBeenCalledWith(expect.any(Request), 'agent:read')
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [{ plain_text: 'hello' }] }) }
  state.key.mockResolvedValue({ ok: true, principal: { userId: 'owner', db: { from: () => query } } })
  expect(await (await readNotes(request())).json()).toMatchObject({ notes: [{ plain_text: 'hello' }] })
  expect(query.eq).toHaveBeenCalledWith('user_id', 'owner')
  expect(query.contains).toHaveBeenCalledWith('source_metadata', { kind: 'agent_note' })
  expect(query.is).toHaveBeenCalledWith('deleted_at', null)
  expect(query.is).toHaveBeenCalledWith('archived_at', null)
})

it('IOS-024 exposes both entry points on web and iPhone', () => {
  for (const path of ['mobile/src/screens/SettingsScreen.tsx', 'src/components/settings/MachinesSettings.tsx'])
    expect(readFileSync(path, 'utf8')).toContain('<AgentJobs')
  expect(readFileSync('mobile/src/components/AgentJobSheet.tsx', 'utf8')).toContain('<AgentNote')
  const shared = readFileSync('src/components/agents/AgentJobs.tsx', 'utf8')
  expect(shared).toContain('Note for agents')
  expect(shared).toContain('jobId={job.id}')
})

it('IOS-024 supplies context only to the next verified turn, including redelivery', async () => {
  const { withThreadNotes } = await import('@/lib/devices/threadNotes')
  const current = { user_id: 'owner', to_device_id: 'mac', thread_id: 'thread', created_at: '2026-12-19T15:00:00Z', body: 'Next task' }
  const notes = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), contains: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    gte: vi.fn().mockResolvedValue({ data: [{ plain_text: 'Check the logs' }] }) }
  const prior = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { created_at: '2026-12-19T14:00:00Z' } }) }
  const db = { from: (table: string) => table === 'notes' ? notes : prior }
  const result = await withThreadNotes(db, current as any)
  expect(result.body).toContain('Check the logs')
  expect(result.body).toContain('Next task')
  expect(await withThreadNotes(db, current as any)).toEqual(result)
  expect(notes.eq).toHaveBeenCalledWith('user_id', 'owner')
  expect(notes.contains).toHaveBeenCalledWith('source_metadata', { kind: 'agent_job_note', device_id: 'mac', thread_id: 'thread' })
  expect(notes.gte).toHaveBeenCalledWith('created_at', '2026-12-19T14:00:00Z')
  expect(notes.lt).toHaveBeenCalledWith('created_at', current.created_at)
  expect(prior.eq).toHaveBeenCalledWith('thread_id', 'thread')
  expect(prior.eq).toHaveBeenCalledWith('to_device_id', 'mac')
  expect(prior.eq).toHaveBeenCalledWith('user_id', 'owner')
  expect(readFileSync('lib/devices/supabaseDeviceStores.ts', 'utf8')).toContain('withThreadNotes')
})

it('IOS-024 lists only owner jobs without returning prompts or replies', async () => {
  const jobs = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [{ id: jobId, to_device_id: 'mac', body: 'private', reply: 'answer', status: 'queued', expires_at: '2000-01-01T00:00Z' }] }) }
  const machines = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ data: [{ id: 'mac', name: 'Laptop' }] }) }
  state.from.mockReturnValueOnce(jobs).mockReturnValueOnce(machines)
  const response = await GET(request())
  expect(await response.json()).toEqual({ jobs: [{ id: jobId, name: 'Laptop', status: 'expired' }] })
  for (const query of [jobs, machines]) expect(query.eq).toHaveBeenCalledWith('user_id', 'owner')
  expect(response.headers.get('cache-control')).toContain('no-store')
})

it('IOS-024 keeps a new thread unchanged without reading notes', async () => {
  const { withThreadNotes } = await import('@/lib/devices/threadNotes')
  const row = { user_id: 'owner', thread_id: 't', to_device_id: 'mac', created_at: '2026-12-19T15:00Z', body: 'Run' }
  const prior = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null }) }
  const db = { from: vi.fn().mockReturnValue(prior) }
  expect(await withThreadNotes(db, row as any)).toBe(row)
  expect(db.from).toHaveBeenCalledTimes(1)
  expect(db.from).toHaveBeenCalledWith('device_messages')
})

it('IOS-024 keeps the app and extension build numbers in sync', () => {
  const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8')
  const builds = Array.from(project.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g), m => Number(m[1]))
  expect(builds.length).toBeGreaterThan(1)
  expect(new Set(builds).size).toBe(1)
  expect(builds[0]).toBeGreaterThanOrEqual(27)
})
