import { beforeEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const allowed = vi.hoisted(() => vi.fn())
vi.mock('@/lib/privacy/aiConsent', () => ({ isAiAllowed: allowed }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))

import { Threads, type Thread } from './threads'

const thread = (user_id: string | null): Thread => ({
  id: 'c1',
  messages: [
    { role: 'visitor', text: 'My calendar will not connect' },
    { role: 'agent', text: 'Which one?' },
  ],
  user_id,
  visitor_hash: user_id ? null : 'v1',
  state: 'ticket',
  lease: null,
  ticket: 'SC-ABC123',
  deadline: null,
})
const threads = () => {
  const store = new Threads({} as SupabaseClient)
  return { store, triage: vi.spyOn(store.tickets, 'triage').mockResolvedValue(undefined) }
}
beforeEach(() => allowed.mockReset())

it('SEC-018 a chat ticket from a member with AI features off is not sent to an AI company', async () => {
  const { store, triage } = threads()
  allowed.mockResolvedValue(false)
  await store.triage(thread('u1'))
  expect(allowed).toHaveBeenCalledWith('u1')
  expect(triage).not.toHaveBeenCalled()
})

it('TKT-003 a chat ticket from a guest or a member with AI on is still sorted', async () => {
  const { store, triage } = threads()
  allowed.mockResolvedValue(true)
  await store.triage(thread('u1'))
  await store.triage(thread(null))
  expect(triage.mock.calls).toEqual([
    ['SC-ABC123', 'My calendar will not connect'],
    ['SC-ABC123', 'My calendar will not connect'],
  ])
  expect(allowed).toHaveBeenCalledTimes(1)
})
