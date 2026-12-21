import { afterEach, expect, it, vi } from 'vitest'
import { AssistantFreeTimeFinder } from '../assistant/freeTime/freeTimeFinder'
import { AgentSolver, agentAlternatives, compareSlots } from './agentSolver'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const window = { start: '2026-04-06T00:00:00Z', end: '2026-04-10T23:59:59Z' }
const sentinel = [{ ...window }]
const log = () => vi.spyOn(console, 'info').mockImplementation(() => {})
const search = (find: () => typeof sentinel) => agentAlternatives({ find }, [], 30, window, { maxResults: 3 })

it('off bypasses the solver and telemetry', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'off')
  const info = log()
  const solve = vi.fn()
  const run = new AgentSolver()
  expect(run.choose(() => sentinel, solve)).toBe(sentinel)
  run.report()
  expect(solve).not.toHaveBeenCalled()
  expect(info).not.toHaveBeenCalled()
})

it.each([undefined, 'shadow', 'unexpected'])('preserves divergent legacy output in mode %s', mode => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', mode)
  const info = log()
  vi.spyOn(performance, 'now').mockReturnValue(0)
  expect(search(() => sentinel)).toBe(sentinel)
  expect(info).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
    event: 'scheduling_solver_shadow', missing: 1, extra: 3, reordered: 0,
    noSlotDisagreements: 0, errors: 0, timeouts: 0,
  })
})

it('on replaces the proposal finder with exact-duration solver candidates', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'on')
  const find = vi.fn()
  const result = search(find)
  expect(find).not.toHaveBeenCalled()
  expect(result).toHaveLength(3)
  for (const slot of result) expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe(1800000)
})

it('on falls back to the legacy finder when the solver throws and logs only a count', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'on')
  const info = log()
  const run = new AgentSolver()
  const legacy = vi.fn(() => sentinel)
  expect(run.choose(legacy, () => { throw Error('private') })).toBe(sentinel)
  expect(legacy).toHaveBeenCalledTimes(1)
  run.report()
  expect(info).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({ event: 'scheduling_solver_fallback', fallbacks: 1 })
  expect(info.mock.calls[0][0]).not.toContain('private')
  info.mockImplementation(() => { throw Error() })
  expect(() => run.report()).not.toThrow()
})

it('on uses the legacy finder for a search over the solver input caps', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'on')
  const info = log()
  const busy = Array.from({ length: 10001 }, (_, i) => ({
    start_time: new Date(Date.parse(window.start) + i * 60000).toISOString(),
    end_time: new Date(Date.parse(window.start) + i * 60000 + 30000).toISOString(),
  }))
  const find = vi.fn(() => sentinel)
  expect(agentAlternatives({ find }, busy, 30, window, { maxResults: 3 })).toBe(sentinel)
  expect(find).toHaveBeenCalledTimes(1)
  expect(info).toHaveBeenCalledTimes(1)
})

it('on logs nothing when the solver succeeds', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'on')
  const info = log()
  expect(search(vi.fn())).toHaveLength(3)
  expect(info).not.toHaveBeenCalled()
})

it('shadow swallows exceptions, timeouts and logging failures', () => {
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'shadow')
  const info = log()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const run = new AgentSolver()
  expect(run.choose(() => sentinel, () => { throw Error('private') })).toBe(sentinel)
  expect(run.choose(() => sentinel, check => { now += 1000; check(); return [] })).toBe(sentinel)
  run.report()
  expect(JSON.parse(info.mock.calls[0][0])).toMatchObject({ errors: 1, timeouts: 1 })
  expect(info.mock.calls[0][0]).not.toContain('private')
  info.mockImplementation(() => { throw Error() })
  expect(() => run.report()).not.toThrow()
})

it('measures relative order independently of insertions and detects empty lists', () => {
  const other = { ...window, start: '2026-04-07T00:00:00Z' }
  expect(compareSlots([window, other], [other, window]).reordered).toBe(2)
  expect(compareSlots([window], [other, window]).reordered).toBe(0)
  expect(compareSlots([], [window]).noSlotDisagreements).toBe(1)
})

it('keeps the full assistant response identical to off and logs once across named stretches', async () => {
  const info = log()
  const finder = new AssistantFreeTimeFinder({ busyBetween: async () => [
    { start_time: '2026-12-02T11:00:00Z', end_time: '2026-12-02T12:00:00Z' },
  ] })
  const request = { text: 'private january 20', timezone: 'UTC', now: new Date('2026-12-02T09:01:00Z'),
    hours: { dayStartHour: 9, dayEndHour: 17, bufferMinutes: 15 } }
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'off')
  const original = await finder.find(request)
  expect(original.length).toBeGreaterThan(1)
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'shadow')
  expect(await finder.find(request)).toStrictEqual(original)
  expect(info).toHaveBeenCalledTimes(1)
  vi.stubEnv('SCHEDULING_SOLVER_MODE', 'on')
  const [near] = await finder.find(request)
  expect(near.windows[0].end).toBe('2026-12-02T10:45:00.000Z')
  expect(near.windows[1].start).toBe('2026-12-02T12:15:00.000Z')
})
