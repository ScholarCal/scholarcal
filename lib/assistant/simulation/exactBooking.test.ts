import { afterEach, expect, it, vi } from 'vitest'
import { resolveBookingIntentFromContract as answer } from '../bookingClarifications'
import { getFinderPreferences, initiateMeetingNegotiation } from '@/lib/agent/negotiator'
import { ScheduleMeetingHandler } from '@/lib/a2a/skillHandlers/scheduleMeetingHandler'
import { sendMeetingProposal } from '@/lib/a2a/client'
import { bookingWindow, exactCandidates, wallInstant } from '@/lib/scheduling/bookingWindow'
import { agentAlternatives } from '@/lib/scheduling/agentSolver'
import { findAlternativeTimes } from '@/lib/gatekeeper/alternativeFinder'

const { db, writes } = vi.hoisted(() => {
  const writes: Record<string, any[]> = {}
  const db = {
    auth: { admin: { getUserById: async () => ({ data: { user: {} } }) } },
    from(table: string) {
      const data = table === 'user_settings' ? { timezone: 'America/New_York' }
        : table === 'claw_agent_pairs' ? { id: 'pair', peer_proxy_origin: 'https://peer.example' }
        : table === 'user_events' ? [] : null
      const chain: any = new Proxy({}, { get(_, key) {
        if (key === 'then') return Promise.resolve({ data }).then.bind(Promise.resolve({ data }))
        if (key === 'insert') return (row: unknown) => {
          ;(writes[table] ??= []).push(row)
          return chain
        }
        if (key === 'single') return async () => ({ data: { id: 'booking', status: 'proposed' } })
        return () => chain
      } })
      return chain
    },
  }
  return { db, writes }
})
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/a2a/client', () => ({
  discoverPeerAgentCard: async () => ({ url: 'https://peer.example' }),
  sendMeetingProposal: vi.fn(async () => ({ id: 'task', contextId: 'conversation', status: { state: 'input-required' } })),
}))
const timezone = 'America/New_York'
const start = '2026-12-21T04:30:00.000Z'
const end = '2026-12-21T05:30:00.000Z'
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks() })

it.each(['off', 'shadow', 'on'])('AST-8833 exact booking replay in %s', async mode => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', mode)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-20T05:02Z'))
  const today = '2026-12-20'
  const window = answer('in the night like 11:30 pm', 'booking_preferred_window', {
    action: 'negotiate_meeting', with: 'Aaliyah', title: 'Talk with Aaliyah', preferred_time_of_day: 'night',
  }, today)!
  const contact = answer('Aaliyah', 'booking_contact', {
    ...window, candidate_contacts: [{ id: 'a', name: 'Aaliyah', email: 'a@example.com' }],
  }, today)!
  const intent = answer('1 hr', 'booking_duration', contact, today)!
  const result = await initiateMeetingNegotiation(db as any, 'owner', intent.with, {
    title: intent.title, durationMinutes: intent.duration_minutes!, exactTime: intent.exact_time!,
    preferredDates: intent.preferred_dates, preferredTimeOfDay: intent.preferred_time_of_day!,
  }, {}, { identity: { getOrCreateProfile: async () => ({}), resolveByEmail: async () => null } } as any)
  expect(result.status).toBe('proposal_sent')
  const sent = vi.mocked(sendMeetingProposal).mock.calls[0][0]
  expect(sent).toMatchObject({ proposedTimes: [{ start, end }], timezone })
  expect(writes.agent_booking_negotiations.at(-1)).toMatchObject({ timezone })
  await new ScheduleMeetingHandler().handle({ skill: 'schedule_meeting', ...sent, timezone }, 'message', {
    db: db as any, recipient: { userId: 'peer', localDid: 'b', peerDid: 'a', pairId: 'pair', peerProxyOrigin: null, peerContactEmail: null },
  })
  expect(writes.agent_booking_candidates.at(-1)).toMatchObject([{ start_time: start, end_time: end, timezone }])
  expect(writes.agent_booking_negotiations.at(-1)).toMatchObject({ timezone, timeframe_start: start, timeframe_end: end })
  expect(exactCandidates(start, timezone, 60, [{ start_time: start, end_time: end }])[0].start).toBe('2026-12-21T03:30:00.000Z')
  expect(() => wallInstant('2027-03-14', '02:30', timezone)).toThrow()
  expect(new Date(wallInstant('2027-11-07', '01:30', timezone)).toISOString()).toBe('2027-11-07T05:30:00.000Z')
})

const now = Date.parse('2026-12-20T17:00Z')
it('AST-8833 anchors tonight to the owner evening date', () => {
  const intent = answer('tonight', 'booking_preferred_window', {
    action: 'negotiate_meeting', with: 'Aaliyah', title: 'Talk',
  }, '2026-12-20')!
  expect(intent.preferred_time_of_day).toBe('night')
  expect(intent.preferred_dates).toEqual(['2026-12-20'])
  expect(bookingWindow(intent.preferred_dates!, timezone, undefined, now, true)).toMatchObject({
    start: '2026-12-21T02:00:00.000Z', end: '2026-12-21T08:00:00.000Z',
  })
})

it.each(['off', 'shadow', 'on'])('A2A-8833 fits the entire hour before 03:00 in %s', mode => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', mode)
  const window = bookingWindow(['2026-12-20'], timezone, '02:00', now, true)
  const two = '2026-12-21T07:00:00.000Z'
  expect(window.exactStart).toBe(two)
  const find = (until: string) => agentAlternatives({ find: findAlternativeTimes },
    [{ start_time: window.start, end_time: until }], 60, window,
    { timezone, ...getFinderPreferences('night') })
  expect(find(two)).toEqual([{ start: two, end: '2026-12-21T08:00:00.000Z' }])
  const late = '2026-12-21T07:30:00.000Z'
  expect(find(late)).toEqual([])
  expect(exactCandidates(late, timezone, 60, [], now, true)).toEqual([])
})

it('A2A-8833 closes at local 03:00 across both DST transitions', () => {
  const spring = bookingWindow(['2027-03-13'], timezone, undefined, now, true)
  expect(spring).toMatchObject({ start: '2027-03-14T02:00:00.000Z', end: '2027-03-14T07:00:00.000Z' })
  expect(bookingWindow(['2027-11-06'], timezone, '01:30', now, true)).toEqual({
    start: '2027-11-07T01:00:00.000Z', end: '2027-11-07T08:00:00.000Z',
    exactStart: '2027-11-07T05:30:00.000Z',
  })
})
