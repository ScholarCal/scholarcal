import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  decodeOrder,
  encodeOrder,
  allowanceFor,
  cents,
  money,
  total,
  FAILED_PRINTS,
  type Quote,
} from './quote'
import { encodePrint, type PrintSpec } from './print'
import { printProfile } from './printProfile'
import { termsInput, prohibited } from './terms'
import { ContractDetail, type Detail } from '../../src/components/contracts/ContractDetail'

const auth = vi.hoisted(() => ({ session: null as null | { authMode: string; user: { id: string } } }))
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: async () => auth.session }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))
import { GET, PUT } from '../../app/api/contracts/print-profile/route'

const spec: PrintSpec = {
  material: 'PETG',
  color: 'Black',
  quantity: 1,
  size: [40, 30, 20],
  scale: 100,
  bytes: 684,
  sha256: 'a'.repeat(64),
  link: 'https://example.com/a.stl',
}
const quote: Quote = {
  currency: 'USD',
  print: 420,
  labor: 500,
  shipping: 605,
  allowance: 92,
  days: 3,
  failed: FAILED_PRINTS,
}

it('TCT-025 keeps money exact and derives the total', () => {
  expect(['', '12', '12.5', '0.07'].map(cents)).toEqual([0, 1200, 1250, 7])
  for (const bad of ['-1', '1.234', '1e3', 'x', '1,50', '1234567']) expect(cents(bad)).toBeNull()
  expect(allowanceFor(420, 500, 10)).toBe(92)
  expect(total(quote)).toBe(1617)
  expect(money(1617, 'USD')).toBe('USD 16.17')
  expect(money(5, 'EUR')).toBe('EUR 0.05')
})

it('TCT-025 round-trips a quote the server accepts and refuses a misleading one', () => {
  const text = encodeOrder(spec, quote)
  expect(text).toContain('\nTotal: USD 16.17\n')
  expect(decodeOrder(text)).toEqual({ spec, quote })
  expect(decodeOrder(encodePrint(spec))).toEqual({ spec, quote: null })
  const terms = { task: 'Stand', deliverable: text, return_method: 'report_text' }
  expect(termsInput.safeParse(terms).success).toBe(true)
  expect(prohibited(text)).toBe(false)
  for (const bad of [
    text.replace('Total: USD 16.17', 'Total: USD 6.17'),
    text.replace('Labor: USD', 'Labor: EUR'),
    text + '\nMore: 1',
    text.replace('Quote (', 'Price ('),
  ])
    expect(decodeOrder(bad)).toBeNull()
  for (const patch of [
    { print: 0, labor: 0, shipping: 0, allowance: 0 },
    { print: -1 },
    { print: 1.5 },
    { shipping: 10_000_000 },
    { days: 0 },
    { days: 61 },
    { days: NaN },
    { failed: ' ' },
    { failed: 'a\nTotal: USD 1.00' },
  ] as Partial<Quote>[])
    expect(() => encodeOrder(spec, { ...quote, ...patch }), JSON.stringify(patch)).toThrow()
})

const detail = (deliverable: string, author: string): Detail => ({
  id: '1',
  revision: 1,
  current_version: 1,
  contract_request_id: 'r',
  state: 'offered',
  sender_user_id: 'customer',
  recipient_user_id: 'printer',
  events: [],
  versions: [
    {
      author_user_id: author,
      terms_hash: '',
      terms: {
        task: 'Stand',
        deliverable,
        return_method: 'report_text',
        reply: null,
        expiry: '2026-12-25T00:00:00Z',
        deadline: null,
        reward_credits: null,
        limits: {
          no_spending: true,
          no_sending_mail: true,
          no_deleting: true,
          ask_before_out_of_scope: true,
        },
      },
    },
  ],
})
const html = (c: Detail, user: string) =>
  renderToStaticMarkup(<ContractDetail c={c} user={user} write={async () => {}} busy={false} />)

it('TCT-025 lets only the printer quote and shows the customer the price before accepting', () => {
  const asked = html(detail(encodePrint(spec), 'customer'), 'printer')
  for (const text of ['Send a quote', 'No price yet', 'Accept', 'Decline', 'Modify'])
    expect(asked).toContain(text)
  expect(html(detail(encodePrint(spec), 'customer'), 'customer')).not.toContain('Send a quote')
  const quoted = html(detail(encodeOrder(spec, { ...quote, failed: '<b>x</b>' }), 'printer'), 'customer')
  for (const text of ['USD 16.17', 'Accept', 'does not take payment', '40 × 30 × 20 mm'])
    expect(quoted).toContain(text)
  expect(quoted).not.toContain('Change quote')
  expect(quoted).not.toContain('<b>x</b>')
  expect(html(detail('A patch', 'customer'), 'printer')).not.toContain('Send a quote')
})

beforeEach(() => {
  rpc.mockReset()
  auth.session = { authMode: 'cookie', user: { id: 'me' } }
})
const put = (body: unknown) =>
  PUT(new Request('https://example.invalid/', { method: 'PUT', body: JSON.stringify(body) }))

it('TCT-025 saves materials for the signed-in owner only', async () => {
  rpc.mockResolvedValue({ data: null, error: null })
  const good = { materials: ['PLA', 'PETG'], color_days: 3 }
  expect((await put(good)).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('contract_print_profile_save', {
    p_user: 'me',
    p_materials: ['PLA', 'PETG'],
    p_color_days: 3,
  })
  rpc.mockClear()
  for (const bad of [
    null,
    { ...good, user_id: 'you' },
    { ...good, materials: ['Lead'] },
    { ...good, materials: ['PLA', 'PLA'] },
    { ...good, color_days: 31 },
  ])
    expect((await put(bad)).status).toBe(400)
  for (const session of [null, { authMode: 'api_key', user: { id: 'me' } }]) {
    auth.session = session
    expect((await put(good)).status).toBe(401)
    expect((await GET(new Request('https://example.invalid/'))).status).toBe(401)
  }
  expect(rpc).not.toHaveBeenCalled()
  expect(printProfile.safeParse({ materials: [], color_days: 0 }).success).toBe(true)
})

it('TCT-025 reports an unavailable store without leaking its error', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'secret detail' } })
  const r = await GET(new Request('https://example.invalid/'))
  expect(r.status).toBe(503)
  expect(await r.text()).not.toContain('secret')
})
