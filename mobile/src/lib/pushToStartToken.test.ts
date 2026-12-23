import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  observeTokens: vi.fn(async () => ({ supported: true })),
  listeners: new Map<string, (data: any) => void>(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios' },
  registerPlugin: () => ({
    observeTokens: native.observeTokens,
    addListener: vi.fn(async (name: string, fn: (data: any) => void) => { native.listeners.set(name, fn); return { remove: async () => undefined } }),
  }),
}))

import { pushSubscriptionPayload } from './pushRegistration'
import { registerLiveActivityTokens } from './liveCountdown'
import { forgetNativeTokensForTest } from './liveActivityTokens'

function stubPage() {
  const handlers = new Map<string, () => void>()
  const target = { addEventListener: (name: string, fn: () => void) => handlers.set(name, fn), removeEventListener: (name: string) => handlers.delete(name) }
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', { ...target, visibilityState: 'visible' })
  return handlers
}

describe('push-to-start token registration (NTF-021)', () => {
  afterEach(() => { vi.unstubAllGlobals(); native.observeTokens.mockClear(); native.listeners.clear(); forgetNativeTokensForTest() })

  it('TC-NTF021-01: the native plugin reports the token the phone already holds, not only later changes', () => {
    const swift = readFileSync(join(__dirname, '../../../ios/App/App/NextEventPlugin.swift'), 'utf8')
    const observe = swift.slice(swift.indexOf('@objc func observeTokens'), swift.indexOf('@objc func shareNextEvent'))
    // The stream alone stays silent on a launch where the token did not change.
    expect(observe).toMatch(/Activity<NextEventAttributes>\.pushToStartToken\b(?!Updates)/)
    expect(observe).toContain('pushToStartTokenUpdates')
    // Every call reports it, so it must run before the "already observing" return.
    expect(observe.indexOf('reportCurrentPushToStartToken()')).toBeGreaterThan(-1)
    expect(observe.indexOf('reportCurrentPushToStartToken()')).toBeLessThan(observe.indexOf('if self.observingTokens { return }'))
  })

  it('TC-NTF021-04: countdowns the app starts itself ask for a push token, so iOS issues the push-to-start token', () => {
    const swift = readFileSync(join(__dirname, '../../../ios/App/App/NextEventPlugin.swift'), 'utf8')
    const requests = swift.match(/Activity\.request\(attributes: NextEventAttributes[\s\S]*?pushType: (\.token|nil)\)/g) ?? []
    expect(requests.length).toBe(2)
    for (const request of requests) expect(request).toMatch(/pushType: \.token\)$/)
  })

  it('TC-NTF021-02: the app asks again whenever it comes to the foreground and registers a token once', async () => {
    const handlers = stubPage()
    const post = vi.fn(async () => ({}))
    const stop = await registerLiveActivityTokens(post)
    expect(native.observeTokens).toHaveBeenCalledTimes(1)
    handlers.get('visibilitychange')?.()
    expect(native.observeTokens).toHaveBeenCalledTimes(2)
    // The native side reports the same token on each ask; it is registered once.
    native.listeners.get('pushToStartToken')?.({ token: 'AB'.repeat(32) })
    native.listeners.get('pushToStartToken')?.({ token: 'AB'.repeat(32) })
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/notifications/live-activity', { kind: 'push_to_start', token: 'ab'.repeat(32) })
    stop()
  })

  it('TC-NTF021-08: both iOS token families share one installation across rotations', async () => {
    stubPage()
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) })
    const post = vi.fn(async () => ({}))
    const stop = await registerLiveActivityTokens(post)
    native.listeners.get('pushToStartToken')?.({ token: 'ab'.repeat(32) })
    const id = [...storage.values()][0]
    expect(id).toBeTruthy()
    expect(post).toHaveBeenCalledWith('/api/notifications/live-activity', expect.objectContaining({ installation_id: id }))
    for (const token of ['old', 'new']) expect(pushSubscriptionPayload('ios', token)).toHaveProperty('installation_id', id)
    expect(pushSubscriptionPayload('android', 'token')).not.toHaveProperty('installation_id')
    stop()
  })

  it('TC-NTF021-03: a hidden app does not ask', async () => {
    const handlers = stubPage()
    const stop = await registerLiveActivityTokens(vi.fn(async () => ({})))
    ;(document as any).visibilityState = 'hidden'
    handlers.get('visibilitychange')?.()
    expect(native.observeTokens).toHaveBeenCalledTimes(1)
    stop()
  })
})
