import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createTokenRegistrar, forgetNativeTokensForTest, knownNativeTokens, liveActivityTokenBody, registrationRetryDelay, rememberNativeToken, stopTokenRegistrations } from './liveActivityTokens'

it('TC-NTF017-08: builds the token registration body; activity tokens carry their event', () => {
  const hex = 'AB'.repeat(32)
  expect(liveActivityTokenBody('push_to_start', hex)).toEqual({ kind: 'push_to_start', token: 'ab'.repeat(32) })
  expect(liveActivityTokenBody('activity', hex, 'evt-1')).toEqual({ kind: 'activity', token: 'ab'.repeat(32), event_id: 'evt-1' })
  expect(liveActivityTokenBody('activity', hex)).toBeNull()
  expect(liveActivityTokenBody('push_to_start', 'xyz')).toBeNull()
  expect(liveActivityTokenBody('push_to_start', undefined)).toBeNull()
})

it('TC-NTF017-12: sign-out releases the countdown tokens before the session ends; failed registrations retry', () => {
  const settings = readFileSync(resolve(__dirname, '../screens/SettingsScreen.tsx'), 'utf8')
  expect(settings).toMatch(/await releaseLiveActivityTokens\([^\n]+\)\s+await supabase\.auth\.signOut\(\{ scope: 'local' \}\)/)
  expect(settings).toContain('onClick={() => void signOut()}')
  const live = readFileSync(resolve(__dirname, 'liveCountdown.ts'), 'utf8')
  expect(live).toContain("window.addEventListener('online', retryFailed)")
})

it('TC-NTF017-13: a failed registration POST retries with bounded backoff and when the phone is back, and stops on account change', async () => {
  vi.useFakeTimers()
  try {
    let online = false
    const post = vi.fn(async () => { if (!online) throw new Error('offline') })
    const tracked: string[] = []
    const registrar = createTokenRegistrar(post, { onTracked: (token) => tracked.push(token), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (timer) => clearTimeout(timer) })
    const body = liveActivityTokenBody('push_to_start', 'ab'.repeat(32))!
    registrar.submit(body)
    await vi.advanceTimersByTimeAsync(0)
    expect(post).toHaveBeenCalledTimes(1)
    expect(registrar.pending()).toEqual([body])
    // The same token reported again is not a second registration while one is pending.
    registrar.submit(body)
    expect(post).toHaveBeenCalledTimes(1)
    // Backoff: retried after 30 s, then 60 s.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(post).toHaveBeenCalledTimes(2)
    // Connectivity / foreground: retried immediately, and it lands.
    online = true
    registrar.retryFailed()
    await vi.advanceTimersByTimeAsync(0)
    expect(post).toHaveBeenCalledTimes(3)
    expect(registrar.pending()).toEqual([])
    // No stray retry after success.
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(post).toHaveBeenCalledTimes(3)
    expect(tracked).toContain(body.token)
    expect(registrationRetryDelay(0)).toBe(30_000)
    expect(registrationRetryDelay(10)).toBe(15 * 60_000)

    // Account change cancels pending retries.
    online = false
    const other = createTokenRegistrar(post)
    other.submit(liveActivityTokenBody('push_to_start', 'cd'.repeat(32))!)
    await vi.advanceTimersByTimeAsync(0)
    const calls = post.mock.calls.length
    other.stop()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    other.retryFailed()
    expect(post).toHaveBeenCalledTimes(calls)
  } finally {
    vi.useRealTimers()
  }
})

it('TC-NTF017-16: the last native tokens are replayed to the next account, and the app wires replay, foreground retry and release retry', () => {
  forgetNativeTokensForTest()
  rememberNativeToken(liveActivityTokenBody('push_to_start', 'ab'.repeat(32))!)
  rememberNativeToken(liveActivityTokenBody('activity', 'ef'.repeat(32), 'evt-1')!)
  // A rotated push-to-start token replaces the old one.
  rememberNativeToken(liveActivityTokenBody('push_to_start', 'cd'.repeat(32))!)
  expect(knownNativeTokens()).toEqual([
    { kind: 'activity', token: 'ef'.repeat(32), event_id: 'evt-1' },
    { kind: 'push_to_start', token: 'cd'.repeat(32) },
  ])
  const live = readFileSync(resolve(__dirname, 'liveCountdown.ts'), 'utf8')
  expect(live).toContain('for (const body of knownNativeTokens()) registrar.submit(body)')
  expect(live).toContain("document.addEventListener('visibilitychange', onVisible)")
  expect(live).toContain('registrar.stop()')
  expect(live).toMatch(/for \(let attempt = 0; attempt < 2; attempt\+\+\)/)
})

it('TC-NTF017-21: the push-to-start token survives any number of activity tokens, so an account switch can always replay it', () => {
  forgetNativeTokensForTest()
  rememberNativeToken(liveActivityTokenBody('push_to_start', 'ab'.repeat(32))!)
  for (let i = 0; i < 30; i++) rememberNativeToken(liveActivityTokenBody('activity', (i + 16).toString(16).padStart(2, '0').repeat(32), 'evt-' + i)!)
  const known = knownNativeTokens()
  expect(known.filter((body) => body.kind === 'push_to_start')).toEqual([{ kind: 'push_to_start', token: 'ab'.repeat(32) }])
  expect(known.filter((body) => body.kind === 'activity')).toHaveLength(20)
  // The newest activity tokens are the ones kept.
  expect(known.some((body) => body.event_id === 'evt-29')).toBe(true)
  expect(known.some((body) => body.event_id === 'evt-0')).toBe(false)
})

it('TC-NTF017-22: sign-out stops registration first: no retry or in-flight POST can re-register a token after the release', async () => {
  vi.useFakeTimers()
  try {
    const order: string[] = []
    let finishInFlight!: () => void
    const post = vi.fn((body: { token: string }) => {
      order.push('post ' + body.token.slice(0, 2))
      if (body.token.startsWith('cd')) return new Promise<void>((resolve) => { finishInFlight = () => { order.push('post cd done'); resolve() } })
      return Promise.reject(new Error('offline'))
    })
    const registrar = createTokenRegistrar(post)
    registrar.submit(liveActivityTokenBody('push_to_start', 'ab'.repeat(32))!)
    registrar.submit(liveActivityTokenBody('activity', 'cd'.repeat(32), 'evt-1')!)
    await vi.advanceTimersByTimeAsync(0)
    const stopping = stopTokenRegistrations().then(() => order.push('stopped'))
    await vi.advanceTimersByTimeAsync(0)
    expect(order).not.toContain('stopped')
    finishInFlight()
    await stopping
    order.push('release')
    // The failed one's backoff and a reconnect retry both stay quiet.
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    registrar.retryFailed()
    registrar.submit(liveActivityTokenBody('push_to_start', 'ef'.repeat(32))!)
    expect(order).toEqual(['post ab', 'post cd', 'post cd done', 'stopped', 'release'])
    const live = readFileSync(resolve(__dirname, 'liveCountdown.ts'), 'utf8')
    expect(live.indexOf('await stopTokenRegistrations()')).toBeGreaterThan(live.indexOf('export async function releaseLiveActivityTokens'))
    expect(live.indexOf('await stopTokenRegistrations()')).toBeLessThan(live.indexOf("remove('/api/notifications/live-activity'"))
  } finally {
    vi.useRealTimers()
  }
})
