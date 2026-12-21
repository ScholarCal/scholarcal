import { describe, expect, it } from 'vitest'
import { CachedWebLookupProvider, DEFAULT_LOOKUP_TTL_MS } from './CachedWebLookupProvider'
import type { WebLookupProvider, WebLookupResult } from './WebLookupProvider'

/** Counts calls so a cache hit is provable rather than inferred. */
class CountingProvider implements WebLookupProvider {
  calls: string[] = []
  constructor(private readonly result: WebLookupResult = { ok: true, content: 'Dec 18, 2026 (marvel.com)' }) {}
  async lookup(query: string): Promise<WebLookupResult> {
    this.calls.push(query)
    return this.result
  }
}

/** Controllable clock, so TTL is tested without waiting. */
function clock(start = 0) {
  let now = start
  return { now: () => now, advance: (ms: number) => { now += ms } }
}

describe('caching', () => {
  it('TC-CWL-01: a repeat query inside the window does not hit the provider again', async () => {
    const inner = new CountingProvider()
    const provider = new CachedWebLookupProvider(inner, DEFAULT_LOOKUP_TTL_MS, clock().now)
    await provider.lookup('when is avengers doomsday out')
    await provider.lookup('when is avengers doomsday out')
    expect(inner.calls).toHaveLength(1)
  })

  it('TC-CWL-02: casing and spacing do not make it a different question', async () => {
    const inner = new CountingProvider()
    const provider = new CachedWebLookupProvider(inner, DEFAULT_LOOKUP_TTL_MS, clock().now)
    await provider.lookup('When is Avengers Doomsday out?')
    await provider.lookup('  when is   avengers doomsday out?  ')
    expect(inner.calls).toHaveLength(1)
  })

  it('TC-CWL-03: the entry expires after the TTL', async () => {
    const inner = new CountingProvider()
    const time = clock()
    const provider = new CachedWebLookupProvider(inner, 1000, time.now)
    await provider.lookup('next heat home game')
    time.advance(999)
    await provider.lookup('next heat home game')
    expect(inner.calls).toHaveLength(1)
    time.advance(2)
    await provider.lookup('next heat home game')
    expect(inner.calls).toHaveLength(2)
  })

  it('TC-CWL-04: a distinct query is not served from another query\'s entry', async () => {
    const inner = new CountingProvider()
    const provider = new CachedWebLookupProvider(inner, DEFAULT_LOOKUP_TTL_MS, clock().now)
    await provider.lookup('a')
    await provider.lookup('b')
    expect(inner.calls).toEqual(['a', 'b'])
  })
})

describe('failures are not cached', () => {
  it('TC-CWL-05: a failed lookup is retried rather than remembered', async () => {
    // Caching a timeout would turn one bad moment into fifteen minutes of
    // refusing a question that would now succeed.
    const inner = new CountingProvider({ ok: false, error: 'Web lookup took too long.' })
    const provider = new CachedWebLookupProvider(inner, DEFAULT_LOOKUP_TTL_MS, clock().now)
    await provider.lookup('flaky')
    await provider.lookup('flaky')
    expect(inner.calls).toHaveLength(2)
  })

  it('TC-CWL-06: a later failure clears a previously cached success', async () => {
    let result: WebLookupResult = { ok: true, content: 'first' }
    const inner: WebLookupProvider = { lookup: async () => result }
    const time = clock()
    const provider = new CachedWebLookupProvider(inner, 1000, time.now)
    expect((await provider.lookup('q')).ok).toBe(true)
    time.advance(2000)
    result = { ok: false, error: 'down' }
    expect((await provider.lookup('q')).ok).toBe(false)
    // The stale success must not resurface once the provider is failing.
    result = { ok: false, error: 'still down' }
    expect((await provider.lookup('q')).ok).toBe(false)
  })
})

describe('it stays a pass-through', () => {
  it('TC-CWL-07: the provider result is returned unmodified', async () => {
    const payload: WebLookupResult = { ok: true, content: 'Dec 18, 2026 (marvel.com)' }
    const provider = new CachedWebLookupProvider({ lookup: async () => payload }, 1000, clock().now)
    expect(await provider.lookup('x')).toEqual(payload)
  })
})
