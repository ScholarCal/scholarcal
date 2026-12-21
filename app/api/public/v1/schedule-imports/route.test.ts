import { beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { POST } from './route'
import { POST as confirm } from './[id]/confirm/route'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), session: vi.fn(), access: vi.fn(), rpc: vi.fn(), sync: vi.fn() }))
vi.mock('@/lib/publicApi/agentAuth', () => ({ authenticateAgentKey: mocks.auth }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser: mocks.session } }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/sharedCalendars/destination', () => ({ resolveWritableCalendarDestination: mocks.access }))
vi.mock('@/lib/notifications/reminderQueue', () => ({ syncEventReminderQueue: mocks.sync }))

const id = '11111111-1111-4111-8111-111111111111'
let record: any
const proposals: any[] = []
let events: any[] = []
const secondId = '22222222-2222-4222-8222-222222222222'
const db = {
  rpc: mocks.rpc,
  from(table: string) {
    const filters: Record<string, string> = {}
    return {
      select() { return this },
      eq(key: string, value: string) { filters[key] = value; return this },
      insert(row: any) {
        if (table === 'schedule_imports') {
          record = { ...row, id: proposals.length ? secondId : id }
          proposals.push(record)
        }
        return this
      },
      contains(key: string, values: string[]) {
        return { limit: () => ({
          data: events.filter(row => Object.entries(filters).every(([k, v]) => row[k] === v)
            && values.every(value => row[key].includes(value))).slice(0, 1),
        }) }
      },
      update(changes: object) {
        const query = {
          eq(key: string, value: string) { filters[key] = value; return query },
          then(resolve: (result: object) => void) {
            for (const row of proposals) {
              if (Object.entries(filters).every(([k, v]) => row[k] === v)) Object.assign(row, changes)
            }
            resolve({ error: null })
          },
        }
        return query
      },
      single() { return { data: record } },
      maybeSingle() {
        if (table === 'user_settings') return { data: { timezone: 'America/New_York' } }
        return { data: proposals.find(row => Object.entries(filters).every(([k, v]) => row[k] === v)) ?? null }
      },
    }
  },
}
beforeEach(() => {
  vi.clearAllMocks()
  record = null
  proposals.length = 0
  events = []
  mocks.session.mockResolvedValue({ data: { user: { id: 'owner' } } })
  mocks.auth.mockResolvedValue({ ok: true, principal: { userId: 'owner', db } })
  mocks.access.mockResolvedValue({ ok: true, destination: { name: 'Personal', id: 'personal', sharedCalendarId: null } })
  mocks.rpc.mockImplementation((_, { p_rows }) => {
    events.push(...p_rows)
    record.receipt = { imported: p_rows.length, status: 'imported' }
    return { data: { rows: p_rows, receipt: record.receipt } }
  })
})
function upload(file = new File([readFileSync('lib/scheduleImport/fixtures/quarter.ics')], 'quarter.ics')) {
  const body = new FormData()
  body.append('file', file)
  return POST(new Request('http://localhost', { method: 'POST', headers: { Authorization: 'Bearer test' }, body }))
}
const approve = (body: object = {}, proposalId = id) => confirm(new Request('http://localhost', {
  method: 'POST', body: JSON.stringify(body),
}), { params: Promise.resolve({ id: proposalId }) })

it('proposes by scoped key, then commits by owner session once with bounded rows and reminders', async () => {
  const response = await upload()
  expect(await response.json()).toMatchObject({ status: 'needs_confirmation', term_end: '2027-03-17', id })
  expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), 'agent:write')
  expect(mocks.rpc).not.toHaveBeenCalled()
  expect((await approve({ term_start: '2027-02-30' })).status).toBe(400)
  for (let i = 0; i < 2; i++) expect(await (await approve()).json()).toMatchObject({ imported: 22 })
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
  expect(mocks.sync).toHaveBeenCalledTimes(22)
})
it('rejects another owner and lost calendar rights', async () => {
  await upload()
  mocks.session.mockResolvedValueOnce({ data: { user: { id: 'other' } } })
  expect((await approve()).status).toBe(404)
  mocks.access.mockResolvedValue({ ok: false, message: 'Read only' })
  expect((await approve()).status).toBe(403)
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it('requires dates when missing and permits explicit corrections', async () => {
  const csv = 'title,day_of_week,start_time,end_time\nLab,Monday,10:00,11:00'
  expect(await (await upload(new File([csv], 'classes.csv'))).json()).toMatchObject({ term_start: null, term_end: null })
  expect((await approve()).status).toBe(400)
  expect(await (await approve({ term_start: '2027-01-04', term_end: '2027-01-11' })).json()).toMatchObject({ imported: 2 })
})
it('rejects large or unsupported input and never falls back from a bad key to a session', async () => {
  expect((await upload(new File([new Uint8Array(8388609)], 'big.csv'))).status).toBe(413)
  expect((await upload(new File(['file'], 'bad.exe'))).status).toBe(415)
  mocks.auth.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) })
  expect((await upload()).status).toBe(403)
  expect(mocks.session).not.toHaveBeenCalled()
})

it('re-imports an identical file after its batch is deleted while old confirmations stay idempotent', async () => {
  await upload()
  await approve()
  expect(events).toHaveLength(22)
  events.splice(1)
  expect(await (await upload()).json()).toMatchObject({ status: 'imported' })
  events.length = 0
  expect(await (await upload()).json()).toMatchObject({ status: 'needs_confirmation', id: secondId })
  expect(await (await upload()).json()).toMatchObject({ id: secondId })
  expect(await (await approve()).json()).toMatchObject({ imported: 22 })
  expect(events).toHaveLength(0)
  expect(await (await approve({}, secondId)).json()).toMatchObject({ imported: 22 })
  expect(events).toHaveLength(22)
  expect(mocks.rpc).toHaveBeenCalledTimes(2)
})
