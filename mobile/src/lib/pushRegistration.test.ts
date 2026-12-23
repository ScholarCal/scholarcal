import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DevicePushToken,
  PUSH_REREGISTER_RESUME_INTERVAL_MS,
  SilentPushReregistration,
  pushSubscriptionPayload,
  upsertPushSubscription,
  type SilentPushReregistrationDeps,
} from './pushRegistration'

function setup(overrides: Partial<SilentPushReregistrationDeps> = {}) {
  let now = Date.parse('2026-11-19T12:00:00Z')
  const deps = {
    checkPermission: vi.fn(async () => 'granted'),
    currentUserId: vi.fn(async (): Promise<string | null> => 'user-1'),
    obtainToken: vi.fn(async () => 'a'.repeat(64)),
    upsert: vi.fn(async () => undefined),
    now: () => now,
    log: vi.fn(),
    ...overrides,
  }
  return { deps, sut: new SilentPushReregistration(deps), advance: (ms: number) => { now += ms } }
}

describe('push subscription payload (NTF-010)', () => {
  it('TC-NTF010-01: explicit and silent flows send the same upsert body', async () => {
    expect(pushSubscriptionPayload('ios', 'tok')).toEqual({ channel: 'mobile_push', provider: 'apns', token: 'tok', device_label: 'ios ScholarCal app' })
    expect(pushSubscriptionPayload('android', 'tok')).toEqual({ channel: 'mobile_push', provider: 'fcm', token: 'tok', device_label: 'android ScholarCal app' })
    const post = vi.fn(async () => ({}))
    await upsertPushSubscription(post, 'ios', 'tok')
    expect(post).toHaveBeenCalledWith('/api/notifications/subscriptions', pushSubscriptionPayload('ios', 'tok'))
  })
})

describe('SilentPushReregistration (NTF-010)', () => {
  it('TC-NTF010-02: on launch, re-registers and upserts when permission is already granted and a user is signed in', async () => {
    const { deps, sut } = setup()
    expect(await sut.onLaunch()).toBe('registered')
    expect(deps.obtainToken).toHaveBeenCalledTimes(1)
    expect(deps.upsert).toHaveBeenCalledWith('a'.repeat(64))
  })

  it('TC-NTF010-03: never registers (and so never prompts) without an existing grant', async () => {
    for (const permission of ['prompt', 'prompt-with-rationale', 'denied']) {
      const { deps, sut } = setup({ checkPermission: vi.fn(async () => permission) })
      expect(await sut.onLaunch()).toBe('skipped:not-granted')
      expect(deps.obtainToken).not.toHaveBeenCalled()
      expect(deps.upsert).not.toHaveBeenCalled()
    }
  })

  it('TC-NTF010-04: does nothing while signed out', async () => {
    const { deps, sut } = setup({ currentUserId: vi.fn(async () => null) })
    expect(await sut.onLaunch()).toBe('skipped:signed-out')
    expect(deps.checkPermission).not.toHaveBeenCalled()
  })

  it('TC-NTF010-05: runs at most once per launch, and on resume only after 12 h', async () => {
    const { deps, sut, advance } = setup()
    await sut.onLaunch()
    expect(await sut.onLaunch()).toBe('skipped:debounced')
    advance(60_000)
    expect(await sut.onResume()).toBe('skipped:debounced')
    advance(PUSH_REREGISTER_RESUME_INTERVAL_MS)
    expect(await sut.onResume()).toBe('registered')
    expect(await sut.onResume()).toBe('skipped:debounced')
    expect(deps.upsert).toHaveBeenCalledTimes(2)
  })

  it('TC-NTF010-06: a different user signing in on the same launch registers the device for them', async () => {
    let user = 'user-1'
    const { deps, sut } = setup({ currentUserId: vi.fn(async () => user) })
    await sut.onLaunch()
    user = 'user-2'
    expect(await sut.onLaunch()).toBe('registered')
    expect(deps.upsert).toHaveBeenCalledTimes(2)
  })

  it('TC-NTF010-07: swallows and logs registration and upsert errors', async () => {
    const { deps, sut } = setup({ upsert: vi.fn(async () => { throw new Error('Could not reach ScholarCal.') }) })
    await expect(sut.onLaunch()).resolves.toBe('failed')
    expect(deps.log).toHaveBeenCalledWith('[mobile/push] silent re-registration failed', 'Could not reach ScholarCal.')

    const timeout = setup({ obtainToken: vi.fn(async () => { throw new Error('Push registration timed out.') }) })
    await expect(timeout.sut.onLaunch()).resolves.toBe('failed')
    // A failed attempt still counts against the launch debounce.
    await expect(timeout.sut.onLaunch()).resolves.toBe('skipped:debounced')
  })

  it('TC-NTF010-08: launch and resume firing together register once', async () => {
    const { deps, sut } = setup()
    const [first, second] = await Promise.all([sut.onLaunch(), sut.onResume()])
    expect([first, second].sort()).toEqual(['registered', 'skipped:in-flight'])
    expect(deps.upsert).toHaveBeenCalledTimes(1)
  })
})

describe('token refresh before a test push (NTF-018)', () => {
  it('TC-NTF018-01: Send test re-registers even right after launch, and never prompts', async () => {
    const { deps, sut } = setup()
    await sut.onLaunch()
    expect(await sut.beforeTest()).toBe('registered')
    expect(deps.upsert).toHaveBeenCalledTimes(2)
    const denied = setup({ checkPermission: vi.fn(async () => 'denied') })
    expect(await denied.sut.beforeTest()).toBe('skipped:not-granted')
    expect(denied.deps.obtainToken).not.toHaveBeenCalled()
  })

  it('TC-NTF018-02: a test waits for a registration already under way, and a failure does not block the test', async () => {
    let release: () => void = () => {}
    const { deps, sut } = setup({ upsert: vi.fn(() => new Promise<void>((resolve) => { release = resolve })) })
    const launch = sut.onLaunch()
    const test = sut.beforeTest()
    await vi.waitFor(() => expect(deps.upsert).toHaveBeenCalledTimes(1))
    release()
    expect(await launch).toBe('registered')
    expect(await test).toBe('registered')
    expect(deps.upsert).toHaveBeenCalledTimes(1)
    const failing = setup({ obtainToken: vi.fn(async () => { throw new Error('no APNs') }) })
    await expect(failing.sut.beforeTest()).resolves.toBe('failed')
  })
})

describe('NTF-022: a signed-out phone gets no notifications', () => {
  it('TC-NTF022-04: sign-out releases the token this phone registered, and nothing registers until the next sign-in', async () => {
    const device = new DevicePushToken()
    device.remember('token-a')
    const remove = vi.fn(async () => ({}))
    const lookUp = vi.fn(async () => 'token-os')
    expect(await device.release(remove, lookUp)).toBe('released')
    expect(remove).toHaveBeenCalledWith('/api/notifications/subscriptions', { token: 'token-a' })
    expect(lookUp).not.toHaveBeenCalled()
    expect(device.accepting).toBe(false)
    // A registration that finishes during sign-out is not remembered.
    device.remember('token-late')
    device.reopen()
    expect(device.accepting).toBe(true)
    expect(await device.release(remove, async () => null)).toBe('nothing')
  })

  it('TC-NTF022-05: a phone that did not register this launch asks the OS; a failed release is retried once and never throws', async () => {
    vi.useFakeTimers()
    try {
      const device = new DevicePushToken()
      const remove = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
      const first = device.release(remove, async () => 'token-os')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await first).toBe('released')
      expect(remove).toHaveBeenCalledTimes(2)
      expect(remove).toHaveBeenLastCalledWith('/api/notifications/subscriptions', { token: 'token-os' })

      device.reopen()
      device.remember('token-b')
      const failing = device.release(vi.fn().mockRejectedValue(new Error('offline')), async () => null)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await failing).toBe('failed')
      // The OS lookup failing is not an error either.
      device.reopen()
      expect(await device.release(vi.fn(), async () => { throw new Error('no token') })).toBe('nothing')
    } finally { vi.useRealTimers() }
  })

  it('TC-NTF022-07: a registration under way when sign-out starts finishes before the release, so it cannot bring the row back', async () => {
    const device = new DevicePushToken()
    const order: string[] = []
    let land: () => void = () => {}
    const registering = device.register('token-a', () => new Promise<void>((resolve) => { land = () => { order.push('registered'); resolve() } }))
    const releasing = device.release(async () => { order.push('released'); return {} }, async () => null)
    await Promise.resolve()
    expect(order).toEqual([])
    land()
    await registering
    expect(await releasing).toBe('released')
    expect(order).toEqual(['registered', 'released'])
    // Once the sign-out has started nothing new is sent, and a failed registration does not block it.
    const upsert = vi.fn(async () => {})
    await device.register('token-b', upsert)
    expect(upsert).not.toHaveBeenCalled()
    device.reopen()
    const failed = device.register('token-c', async () => { throw new Error('offline') }).catch(() => 'threw')
    expect(await device.release(async () => ({}), async () => null)).toBe('released')
    expect(await failed).toBe('threw')
  })

  it('TC-NTF022-08: after a sign-out, the same account signing back in registers again in the same launch', async () => {
    const upsert = vi.fn(async () => {})
    const sut = new SilentPushReregistration({ checkPermission: async () => 'granted', currentUserId: async () => 'user-1', obtainToken: async () => 'token-a', upsert, log: () => {} })
    expect(await sut.onLaunch()).toBe('registered')
    expect(await sut.onLaunch()).toBe('skipped:debounced')
    sut.forget()
    expect(await sut.onLaunch()).toBe('registered')
    expect(upsert).toHaveBeenCalledTimes(2)
    // An attempt made while the sign-out was still finishing (app brought to the
    // foreground) is refused but recorded. The sign-in clears it again.
    const device = new DevicePushToken()
    await device.release(async () => ({}), async () => null)
    expect(await sut.onResume()).toBe('skipped:debounced')
    expect(device.reopen()).toBe(true)
    sut.forget()
    expect(await sut.onLaunch()).toBe('registered')
    expect(device.reopen()).toBe(false)
  })

  it('TC-NTF022-06: Settings releases the push token before the session ends', () => {
    const settings = readFileSync(resolve(__dirname, '../screens/SettingsScreen.tsx'), 'utf8')
    expect(settings.indexOf('await releaseDevicePush()')).toBeGreaterThan(-1)
    expect(settings.indexOf('await releaseDevicePush()')).toBeLessThan(settings.indexOf("await supabase.auth.signOut({ scope: 'local' })"))
    const native = readFileSync(resolve(__dirname, 'native.ts'), 'utf8')
    expect(native).toContain('await devicePush.register(token, ')
    expect(native).toContain('if (devicePush.reopen()) pushReregistration.forget()')
  })
})
