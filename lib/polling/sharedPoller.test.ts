import { describe, expect, it, vi } from 'vitest'
import { SharedPoller, type PollerEnvironment, type PollerState } from './sharedPoller'

/** Deterministic environment: manual clock, manual interval ticks, manual visibility. */
class FakeEnvironment implements PollerEnvironment {
  time = 0
  hidden = false
  intervals = new Map<number, () => void>()
  private nextHandle = 1
  private visibilityListeners = new Set<() => void>()
  private focusListeners = new Set<() => void>()
  private invalidateListeners = new Set<() => void>()

  now() { return this.time }
  setInterval(fn: () => void) { const handle = this.nextHandle++; this.intervals.set(handle, fn); return handle }
  clearInterval(handle: unknown) { this.intervals.delete(handle as number) }
  isHidden() { return this.hidden }
  onVisibilityChange(fn: () => void) { this.visibilityListeners.add(fn); return () => { this.visibilityListeners.delete(fn) } }
  onFocus(fn: () => void) { this.focusListeners.add(fn); return () => { this.focusListeners.delete(fn) } }
  onInvalidate(fn: () => void) { this.invalidateListeners.add(fn); return () => { this.invalidateListeners.delete(fn) } }

  tick(ms: number) { this.time += ms; for (const fn of [...this.intervals.values()]) fn() }
  setHidden(hidden: boolean) { this.hidden = hidden; for (const fn of [...this.visibilityListeners]) fn() }
  focus() { for (const fn of [...this.focusListeners]) fn() }
  invalidate() { for (const fn of [...this.invalidateListeners]) fn() }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(responses: Array<unknown | Error>, options: { intervalMs?: number; minRefreshGapMs?: number } = {}) {
  const env = new FakeEnvironment()
  let call = 0
  const load = vi.fn(async () => {
    const next = responses[Math.min(call++, responses.length - 1)]
    if (next instanceof Error) throw next
    return next
  })
  const poller = new SharedPoller<unknown>({ load, intervalMs: options.intervalMs ?? 15_000, minRefreshGapMs: options.minRefreshGapMs ?? 5_000, env })
  return { env, load, poller }
}

describe('SharedPoller', () => {
  it('TC-POLL-01: many subscribers share one timer and one initial request', async () => {
    const { env, load, poller } = setup([{ items: [1] }])
    const a = vi.fn(); const b = vi.fn(); const c = vi.fn()
    poller.subscribe(a); poller.subscribe(b); poller.subscribe(c)
    await flush()

    expect(load).toHaveBeenCalledTimes(1)
    expect(env.intervals.size).toBe(1)
    for (const listener of [a, b, c]) expect(listener).toHaveBeenCalledTimes(1)
  })

  it('TC-POLL-02: unchanged polls do not notify subscribers; changed polls notify once', async () => {
    const { env, load, poller } = setup([{ items: [1] }, { items: [1] }, { items: [1] }, { items: [1, 2] }])
    const listener = vi.fn()
    poller.subscribe(listener)
    await flush()
    env.tick(15_000); await flush()
    env.tick(15_000); await flush()
    expect(load).toHaveBeenCalledTimes(3)
    expect(listener).toHaveBeenCalledTimes(1)

    env.tick(15_000); await flush()
    expect(listener).toHaveBeenCalledTimes(2)
    expect((listener.mock.calls[1][0] as PollerState<unknown>).data).toEqual({ items: [1, 2] })
  })

  it('TC-POLL-03: concurrent refreshes share one in-flight request', async () => {
    const env = new FakeEnvironment()
    const pending = deferred<string>()
    const load = vi.fn(() => pending.promise)
    const poller = new SharedPoller<string>({ load, intervalMs: 15_000, env })
    poller.subscribe(() => {})
    void poller.refresh(); void poller.refresh(); env.tick(15_000); env.focus()

    expect(load).toHaveBeenCalledTimes(1)
    pending.resolve('done')
    await flush()
    expect(poller.getState().data).toBe('done')
  })

  it('TC-POLL-04: invalidation during an in-flight request coalesces into exactly one follow-up', async () => {
    const env = new FakeEnvironment()
    const first = deferred<string>()
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('after-mutation')
    const poller = new SharedPoller<string>({ load, intervalMs: 15_000, env })
    poller.subscribe(() => {})
    env.invalidate(); env.invalidate(); env.invalidate()
    expect(load).toHaveBeenCalledTimes(1)

    first.resolve('before-mutation')
    await flush(); await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(poller.getState().data).toBe('after-mutation')
  })

  it('TC-POLL-05: pauses while hidden and refreshes once on return when stale', async () => {
    const { env, load, poller } = setup([{ n: 1 }])
    poller.subscribe(() => {})
    await flush()
    env.setHidden(true)
    expect(env.intervals.size).toBe(0)
    env.tick(60_000); await flush()
    expect(load).toHaveBeenCalledTimes(1)

    env.setHidden(false); await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(env.intervals.size).toBe(1)
  })

  it('TC-POLL-06: focus or visibility within the refresh gap does not refetch', async () => {
    const { env, load, poller } = setup([{ n: 1 }])
    poller.subscribe(() => {})
    await flush()
    env.time += 1_000
    env.focus(); env.setHidden(true); env.setHidden(false); await flush()
    expect(load).toHaveBeenCalledTimes(1)

    env.time += 5_000
    env.focus(); await flush()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('TC-POLL-07: a late subscriber receives the cached snapshot without a new request', async () => {
    const { env, load, poller } = setup([{ n: 1 }])
    poller.subscribe(() => {})
    await flush()
    env.time += 1_000
    const late = vi.fn()
    poller.subscribe(late)
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
    expect(late).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 1 }, error: null }))
  })

  it('TC-POLL-08: stops the timer and listeners when the last subscriber leaves', async () => {
    const { env, load, poller } = setup([{ n: 1 }])
    const off1 = poller.subscribe(() => {})
    const off2 = poller.subscribe(() => {})
    await flush()
    off1(); expect(env.intervals.size).toBe(1)
    off2(); expect(env.intervals.size).toBe(0)
    env.focus(); env.invalidate(); await flush()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('TC-POLL-09: errors keep the last data, notify once, and clear on recovery', async () => {
    const { env, poller } = setup([{ n: 1 }, new Error('boom'), new Error('boom'), { n: 1 }])
    const listener = vi.fn()
    poller.subscribe(listener)
    await flush()
    env.tick(15_000); await flush()
    env.tick(15_000); await flush()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener.mock.calls[1][0]).toEqual(expect.objectContaining({ data: { n: 1 }, error: 'boom' }))

    env.tick(15_000); await flush()
    expect(listener).toHaveBeenCalledTimes(3)
    expect(poller.getState().error).toBeNull()
  })

  it('TC-POLL-10: reset discards cached data and ignores an in-flight response from before the reset', async () => {
    const env = new FakeEnvironment()
    const stale = deferred<string>()
    const load = vi.fn().mockReturnValueOnce(stale.promise).mockResolvedValue('new-user')
    const poller = new SharedPoller<string>({ load, intervalMs: 15_000, env })
    const listener = vi.fn()
    poller.subscribe(listener)
    poller.reset()
    stale.resolve('old-user')
    await flush(); await flush()
    expect(poller.getState().data).toBe('new-user')
    expect(listener.mock.calls.map(([state]) => state.data)).not.toContain('old-user')
  })

  it('TC-POLL-11: uses a custom signature so volatile fields do not count as changes', async () => {
    const env = new FakeEnvironment()
    const load = vi.fn()
      .mockResolvedValueOnce({ id: 'a', fetchedAt: 1 })
      .mockResolvedValueOnce({ id: 'a', fetchedAt: 2 })
    const poller = new SharedPoller<{ id: string; fetchedAt: number }>({ load, intervalMs: 15_000, env, signature: (data) => data.id })
    const listener = vi.fn()
    poller.subscribe(listener)
    await flush()
    env.tick(15_000); await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('TC-POLL-12: does not start polling at all while the document starts hidden', async () => {
    const env = new FakeEnvironment()
    env.hidden = true
    const load = vi.fn().mockResolvedValue('x')
    const poller = new SharedPoller<string>({ load, intervalMs: 15_000, env })
    poller.subscribe(() => {})
    await flush()
    expect(load).not.toHaveBeenCalled()
    expect(env.intervals.size).toBe(0)
    env.setHidden(false); await flush()
    expect(load).toHaveBeenCalledTimes(1)
  })
  it('TC-POLL-13: onChange fires for observed changes only, not the first load', async () => {
    const env = new FakeEnvironment()
    const onChange = vi.fn()
    const load = vi.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('a').mockResolvedValueOnce('b')
    const poller = new SharedPoller<string>({ load, intervalMs: 15_000, env, onChange })
    poller.subscribe(() => {})
    await flush()
    env.tick(15_000); await flush()
    expect(onChange).not.toHaveBeenCalled()
    env.tick(15_000); await flush()
    expect(onChange).toHaveBeenCalledExactlyOnceWith('b')
  })
})
