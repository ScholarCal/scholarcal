import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/form-token/route'
import { POST } from '@/app/api/contact/route'
import { watchForm } from './server'

const fixture = vi.hoisted(() => ({ after: vi.fn(), insert: vi.fn() }))
vi.mock('next/server', async original => ({
  ...(await original<typeof import('next/server')>()), after: fixture.after,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ insert: fixture.insert, update: () => ({ eq: vi.fn().mockResolvedValue({}) }) }) }),
}))

const send = vi.fn()
const contact = { name: 'Example', email: 'guest@example.invalid', message: 'Private message' }
const request = (token: string) => new Request('http://127.0.0.1/api/contact?private', {
  method: 'POST',
  headers: {
    'x-real-ip': '192.0.2.10', 'user-agent': 'Synthetic browser', 'x-form-token': token,
    'x-form-marker': '1', cookie: 'private', referer: 'http://127.0.0.1/private',
  },
  body: JSON.stringify(contact),
})

beforeEach(() => {
  vi.stubEnv('XYNPRIZE_FORM_SITE_ID', crypto.randomUUID())
  vi.stubEnv('XYNPRIZE_FORM_SECRET', crypto.randomUUID())
  vi.stubEnv('ENTERPRISE_HOST_USER_ID', '')
  vi.stubGlobal('fetch', send)
  fixture.insert.mockReturnValue({ select: () => ({ single: () => ({ data: { id: 'test' } }) }) })
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['XYNPRIZE_FORM_SITE_ID', 'XYNPRIZE_FORM_SECRET'])('is off without %s', async key => {
  vi.stubEnv(key, '')
  expect(GET().status).toBe(404)
  expect((await POST(request(''))).status).toBe(201)
  expect(fixture.after).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it.each(['bot', 'suspicious', 'human', 401, 429, 503, 'timeout'])('ignores %s after saving', async outcome => {
  const response = GET()
  expect(response.headers.get('cache-control')).toContain('no-store')
  const { token } = await response.json()
  expect(token).not.toBe((await GET().json()).token)
  const result = await POST(request(token))
  expect(result.status).toBe(201)
  expect(await result.json()).toEqual({ status: 'received' })
  expect(fixture.insert).toHaveBeenCalledWith({ ...contact, phone: null, source: 'contact' })
  expect(send).not.toHaveBeenCalled()
  if (outcome === 'timeout') send.mockRejectedValue(new DOMException('timeout', 'TimeoutError'))
  else send.mockResolvedValue(Response.json({ verdict: outcome, reasons: [] }, {
    status: typeof outcome === 'number' ? outcome : 200,
  }))
  await fixture.after.mock.calls[0][0]()
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({
    ip: '192.0.2.10', path: '/contact', token, user_agent: 'Synthetic browser', trap_value: '1',
  })
})

it('drops unexpected header contents and tolerates missing lifecycle support', async () => {
  const req = request(contact.email)
  req.headers.set('x-form-marker', contact.message)
  req.headers.set('user-agent', contact.email)
  watchForm(req, '/help')
  await fixture.after.mock.calls[0][0]()
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ ip: '192.0.2.10', path: '/help', trap_value: '' })
  fixture.after.mockImplementation(() => { throw Error('unavailable') })
  expect((await POST(req)).status).toBe(201)
})

it('skips verification without a single trusted IP', () => {
  const req = request('')
  req.headers.delete('x-real-ip')
  req.headers.set('x-forwarded-for', '192.0.2.1')
  watchForm(req, '/book')
  req.headers.set('x-real-ip', '192.0.2.1, 192.0.2.2')
  watchForm(req, '/enterprise')
  expect(fixture.after).not.toHaveBeenCalled()
})
