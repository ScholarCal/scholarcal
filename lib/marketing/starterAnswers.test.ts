import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SupportAgent } from './agent'
import { cited, plans, publicPages } from './product'
import { safeOutput } from './policy'
import { starters } from './shared'
import { PLAN_CATALOG } from '@/lib/billing/planCatalog'
import type { Threads, Thread } from './threads'

const guest = {
  id: 'thread',
  user_id: null,
  messages: [],
  lease: 'lease',
} as unknown as Thread
const provider = vi.fn()
const find = vi.fn(async () => [{ path: '/help', text: 'Help' }])
const step = vi.fn(async () => guest)
const store = { search: { find }, step, db: {} } as unknown as Threads
const ask = (text: string, thread = guest) => new SupportAgent(store, thread, 'v1').fast(text)

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'fixture')
  vi.stubGlobal('fetch', provider)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const mock of [provider, find, step]) mock.mockClear()
})

it.each(starters)(
  'MKT-006 answers the starter "%s" with no search, model or budget call',
  async (starter) => {
    for (const thread of [guest, { ...guest, user_id: 'member' }]) {
      const answer = await ask(starter, thread)
      expect(answer?.role).toBe('agent')
      expect(answer!.text.length).toBeGreaterThan(40)
      expect(answer!.links!.length).toBeGreaterThan(0)
      for (const link of answer!.links!) expect(publicPages).toContain(link)
      expect(answer!.action?.href).toBeTruthy()
      expect(safeOutput(answer!.text)).toBe(true)
    }
    expect(find).not.toHaveBeenCalled()
    expect(provider).not.toHaveBeenCalled()
    expect(step).not.toHaveBeenCalled()
  },
)

it('MKT-006 recognises a starter typed by hand', async () => {
  const expected = await ask('What is ScholarCal?')
  for (const typed of ['whats scholarcal', 'What’s ScholarCal?', ' what is scholarcal '])
    expect(await ask(typed)).toEqual(expected)
  expect(provider).not.toHaveBeenCalled()
})

it('MKT-006 quotes every current plan price from the catalog', async () => {
  const { text } = (await ask('Pricing & plans'))!
  for (const plan of Object.values(PLAN_CATALOG)) {
    expect(text).toContain(`${plan.name} is $${plan.monthlyPrice}`)
    if (plan.annualPrice) expect(text).toContain(`$${plan.annualPrice} a year`)
    expect(text).toContain(`${plan.weekly.aiSchedulingCalls} AI scheduling requests`)
  }
  expect(cited(text + ' [M1]', [{ path: '/pricing', text: plans() }])).not.toBeNull()
})

it('MKT-006 points guests to sign in and members to their settings', async () => {
  const guestAnswer = await ask('Help with my account')
  const memberAnswer = await ask('Help with my account', {
    ...guest,
    user_id: 'member',
  })
  expect(guestAnswer?.action?.href).toBe('/auth/signin')
  expect(memberAnswer?.action?.href).toBe('/settings?tab=general')
})

it('MKT-006 still searches and asks the model for a visitor’s own question', async () => {
  provider.mockResolvedValue(new Response('{}', { status: 400 }))
  await ask('Can I import a syllabus?')
  expect(find).toHaveBeenCalledOnce()
  expect(provider).toHaveBeenCalledOnce()
})

it('MKT-006 logs why the model refused without logging the question', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  provider.mockResolvedValue(
    Response.json(
      {
        error: {
          type: 'insufficient_quota',
          code: 'insufficient_quota',
          message: 'You exceeded your quota asking about a syllabus.',
        },
      },
      { status: 429 },
    ),
  )
  expect(await ask('Can I import a syllabus?')).toBeNull()
  expect(warn).toHaveBeenCalledWith(
    'site.model',
    expect.objectContaining({ status: 429, type: 'insufficient_quota', code: 'insufficient_quota' }),
  )
  expect(JSON.stringify(warn.mock.calls)).not.toContain('syllabus')
})
