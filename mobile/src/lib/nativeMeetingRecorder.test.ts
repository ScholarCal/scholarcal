import { beforeEach, describe, expect, it, vi } from 'vitest'

/** MTG-027: the bridge between the app and the native meeting recorder. */
const listeners = vi.hoisted(() => new Map<string, (event: any) => void>())
const plugin = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  retryUploads: vi.fn(),
  discard: vi.fn(),
  updateAccessToken: vi.fn(),
  addListener: vi.fn(),
}))
const auth = vi.hoisted(() => ({
  refreshSession: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
}))
vi.mock('@scholarcal/capacitor-meeting-recorder', () => ({ ScholarCalMeetingRecorder: plugin }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isPluginAvailable: (name: string) => name === 'ScholarCalMeetingRecorder' },
}))
vi.mock('./api', () => ({ API_ORIGIN: 'https://scholarcal.test' }))
vi.mock('./auth', () => ({ supabase: { auth } }))

import { nativeCaptureAvailable, startNativeCapture } from './nativeMeetingRecorder'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  listeners.clear()
  for (const fn of Object.values(plugin)) fn.mockReset()
  plugin.addListener.mockImplementation(async (name: string, listener: (event: any) => void) => {
    listeners.set(name, listener)
    return { remove: vi.fn(async () => {}) }
  })
  plugin.start.mockResolvedValue({ startedAtMs: 1_000 })
  plugin.updateAccessToken.mockResolvedValue(undefined)
  plugin.discard.mockResolvedValue(undefined)
  auth.refreshSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'fresh-1' } } })
  auth.getSession.mockReset().mockResolvedValue({ data: { session: null } })
  auth.unsubscribe.mockReset()
  auth.onAuthStateChange.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: auth.unsubscribe } } })
})

describe('startNativeCapture', () => {
  it('TC-MOB-NAT-06: starts with a fresh token and the app origin', async () => {
    expect(nativeCaptureAvailable()).toBe(true)
    const capture = await startNativeCapture('meeting-1')
    expect(plugin.start).toHaveBeenCalledWith({
      meetingId: 'meeting-1', apiOrigin: 'https://scholarcal.test', accessToken: 'fresh-1', segmentSeconds: 15,
    })
    expect(capture.startedAtMs).toBe(1_000)
  })

  it('TC-MOB-NAT-07: interruptions reach the handlers and an expired token is replaced', async () => {
    const onInterrupted = vi.fn()
    const onResumed = vi.fn()
    await startNativeCapture('meeting-1', { onInterrupted, onResumed })

    listeners.get('interruption')?.({ interrupted: true })
    listeners.get('interruption')?.({ interrupted: false })
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    expect(onResumed).toHaveBeenCalledTimes(1)

    auth.refreshSession.mockResolvedValue({ data: { session: { access_token: 'fresh-2' } } })
    listeners.get('tokenExpired')?.({})
    await flush()
    expect(plugin.updateAccessToken).toHaveBeenCalledWith({ accessToken: 'fresh-2' })

    // supabase-js refreshing on its own is passed on too.
    const onAuth = auth.onAuthStateChange.mock.calls[0][0]
    onAuth('TOKEN_REFRESHED', { access_token: 'fresh-3' })
    expect(plugin.updateAccessToken).toHaveBeenCalledWith({ accessToken: 'fresh-3' })
  })

  it('TC-MOB-NAT-08: a failed start releases its listeners; discard releases them too', async () => {
    plugin.start.mockRejectedValueOnce(new Error('Microphone access is off.'))
    await expect(startNativeCapture('meeting-1')).rejects.toThrow(/Microphone/)
    expect(auth.unsubscribe).toHaveBeenCalledTimes(1)

    const capture = await startNativeCapture('meeting-2')
    await capture.discard()
    expect(plugin.discard).toHaveBeenCalled()
    expect(auth.unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('TC-MOB-NAT-09: no session at all refuses to start', async () => {
    auth.refreshSession.mockResolvedValue({ data: { session: null } })
    await expect(startNativeCapture('meeting-1')).rejects.toThrow(/sign in again/)
    expect(plugin.start).not.toHaveBeenCalled()
  })
})
