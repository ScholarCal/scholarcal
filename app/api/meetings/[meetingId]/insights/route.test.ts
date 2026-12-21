import { beforeEach, expect, it, vi } from 'vitest'
import { filtersAdminQuestions, insightFocus, insightModes } from '@/lib/meetings/insightModes'
import { POST } from './route'

const call = vi.hoisted(() => vi.fn())
vi.mock('@/lib/meetings/openai', () => ({ callOpenAI: call }))
const auth = vi.hoisted(() => ({ signedIn: true }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => auth.signedIn ? {
    user: { id: 'owner' },
    authMode: 'bearer',
    scopes: [],
    supabase: { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: { id: 'm' } }) }) },
  } : null,
}))
function analyze(mode?: string) {
  return POST(new Request('http://localhost', {
    method: 'POST', body: JSON.stringify({ mode, transcript_text: 'The venue booking deadline is Friday.' }),
  }), { params: Promise.resolve({ meetingId: 'm' }) })
}
beforeEach(() => {
  auth.signedIn = true
  call.mockReset().mockResolvedValue(JSON.stringify({ topics: [], action_items: [], questions: ['What is the venue booking deadline?'] }))
})
it.each(insightModes)('uses the fixed %s prompt and keeps the response schema', async mode => {
  const result = await (await analyze(mode)).json()
  expect(call.mock.calls[0][0]).toContain(insightFocus[mode])
  // Meeting is the default for every existing client and keeps main's filter.
  expect(result.insights.questions).toHaveLength(mode === 'lecture' || mode === 'meeting' ? 0 : 1)
})
it('TC-MTG-INS-01: keeps the original admin-question filter and prompt line for Meeting and Lecture only', async () => {
  const adminLine = 'avoid institutional or admin questions about deadlines, grades, registrar policy'
  for (const mode of insightModes) {
    call.mockClear()
    const result = await (await analyze(mode)).json()
    const filtered = mode === 'meeting' || mode === 'lecture'
    expect(filtersAdminQuestions(mode)).toBe(filtered)
    expect(call.mock.calls[0][0].includes(adminLine)).toBe(filtered)
    expect(result.insights.questions).toEqual(filtered ? [] : ['What is the venue booking deadline?'])
  }
  call.mockClear()
  const legacy = await (await analyze()).json()
  expect(call.mock.calls[0][0]).toContain(adminLine)
  expect(legacy.insights.questions).toEqual([])
})
it('defaults legacy requests to Meeting and rejects unknown modes before inference', async () => {
  expect((await analyze()).status).toBe(200)
  expect(call.mock.calls[0][0]).toContain(insightFocus.meeting)
  expect((await analyze('other')).status).toBe(400)
  expect(call).toHaveBeenCalledTimes(1)
})

it('TC-MTG-INS-02: answers bearer-token clients and refuses anonymous ones before inference (MTG-026)', async () => {
  expect((await analyze('lecture')).status).toBe(200)
  auth.signedIn = false
  call.mockClear()
  expect((await analyze('lecture')).status).toBe(401)
  expect(call).not.toHaveBeenCalled()
})
