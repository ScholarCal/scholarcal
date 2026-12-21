import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PollerEnvironment } from '../polling/sharedPoller'
import {
  inAppNotificationsFeed,
  IN_APP_POLL_MS,
  pendingRequestsFeed,
  resetNotificationFeeds,
  resetNotificationFeedsForTests,
  suggestionCountFeed,
} from './notificationFeeds'

class ManualEnvironment implements PollerEnvironment {
  time = 0
  intervals = new Map<number, { fn: () => void; ms: number }>()
  private handle = 1
  now() { return this.time }
  setInterval(fn: () => void, ms: number) { const h = this.handle++; this.intervals.set(h, { fn, ms }); return h }
  clearInterval(h: unknown) { this.intervals.delete(h as number) }
  isHidden() { return false }
  onVisibilityChange() { return () => {} }
  onFocus() { return () => {} }
  onInvalidate() { return () => {} }
  advance(ms: number) {
    const before = this.time
    this.time += ms
    for (const { fn, ms: every } of [...this.intervals.values()]) {
      const fires = Math.floor(this.time / every) - Math.floor(before / every)
      for (let i = 0; i < fires; i++) fn()
    }
  }
}

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)) }

let env: ManualEnvironment
let inApp: Array<{ id: string; status: string }>
const fetchMock = vi.fn(async (path: string) => {
  const body = path === '/api/notifications/in-app' ? { success: true, notifications: inApp }
    : path === '/api/requests' ? { requests: [] }
      : { suggestions: [{ id: 's1' }] }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
})
const calls = (path: string) => fetchMock.mock.calls.filter(([p]) => p === path).length

beforeEach(() => {
  env = new ManualEnvironment()
  inApp = [{ id: 'n1', status: 'sent' }]
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  resetNotificationFeedsForTests(() => env)
})
afterEach(() => { vi.unstubAllGlobals(); resetNotificationFeedsForTests() })

describe('notification feeds', () => {
  it('TC-NFEED-01: provider + two bells + inbox in one tab poll each endpoint once per interval', async () => {
    const offs = [
      inAppNotificationsFeed().subscribe(() => {}), // alerts provider
      inAppNotificationsFeed().subscribe(() => {}), pendingRequestsFeed().subscribe(() => {}), suggestionCountFeed().subscribe(() => {}), // bell 1
      inAppNotificationsFeed().subscribe(() => {}), pendingRequestsFeed().subscribe(() => {}), suggestionCountFeed().subscribe(() => {}), // bell 2
      pendingRequestsFeed().subscribe(() => {}), // inbox
    ]
    await flush()
    expect([calls('/api/notifications/in-app'), calls('/api/requests'), calls('/api/suggestions')]).toEqual([1, 1, 1])

    for (let i = 0; i < 4; i++) { env.advance(15_000); await flush() }
    // 15s / 30s / 60s cadences over one minute, with nothing changed.
    expect([calls('/api/notifications/in-app'), calls('/api/requests'), calls('/api/suggestions')]).toEqual([5, 3, 2])
    offs.forEach((off) => off())
    expect(env.intervals.size).toBe(0)
  })

  it('TC-NFEED-02: a changed in-app feed refreshes invitations immediately', async () => {
    pendingRequestsFeed().subscribe(() => {})
    inAppNotificationsFeed().subscribe(() => {})
    await flush()
    expect(calls('/api/requests')).toBe(1)

    inApp = [...inApp, { id: 'n2', status: 'sent' }]
    env.advance(IN_APP_POLL_MS); await flush()
    expect(calls('/api/requests')).toBe(2)
  })

  it('TC-NFEED-03: request feeds are per transport and reset clears cached data', async () => {
    const native = vi.fn(async () => ({ requests: [] })) as never
    expect(pendingRequestsFeed()).toBe(pendingRequestsFeed())
    expect(pendingRequestsFeed(native)).not.toBe(pendingRequestsFeed())

    const off = suggestionCountFeed().subscribe(() => {})
    await flush()
    expect(suggestionCountFeed().getState().data).toBe(1)
    off()
    resetNotificationFeeds()
    expect(suggestionCountFeed().getState().data).toBeUndefined()
  })

  it('TC-NFEED-04: a native account switch never serves the previous account invitations, even when the refresh fails', async () => {
    let signedIn = 'user-a'
    const native = vi.fn(async () => {
      if (signedIn === 'user-b') throw new Error('Network request failed')
      return { requests: [{ id: 'invite-for-a', title: 'A only' }] }
    }) as never

    const feedA = pendingRequestsFeed(native, 'user-a')
    expect(pendingRequestsFeed(native, 'user-a')).toBe(feedA)
    const seenA: unknown[] = []
    const offA = feedA.subscribe(({ data }) => { if (data) seenA.push(data) })
    await flush()
    expect(feedA.getState().data).toEqual([{ id: 'invite-for-a', title: 'A only' }])
    offA()

    // Same transport (mobile apiJson), different signed-in account.
    signedIn = 'user-b'
    const feedB = pendingRequestsFeed(native, 'user-b')
    expect(feedB).not.toBe(feedA)
    const statesB: Array<{ data: unknown; error: string | null }> = []
    feedB.subscribe((state) => statesB.push(state))
    await flush()

    expect(statesB.every((state) => state.data === undefined)).toBe(true)
    expect(feedB.getState()).toEqual({ data: undefined, error: 'Network request failed' })
    // The previous account's feed was dropped, not merely hidden.
    expect(feedA.getState().data).toBeUndefined()
    expect(pendingRequestsFeed(native, 'user-b')).toBe(feedB)
  })
})
