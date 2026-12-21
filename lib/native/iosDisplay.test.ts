import { beforeEach, describe, expect, it, vi } from 'vitest'
import config from '../../capacitor.config'

// Model the plugin state after it loads Capacitor's config. Exercising real
// startup catches JS overriding a correct native config (the original bug).
const native = vi.hoisted(() => ({
  status: { overlays: false, style: '', visible: true },
  addListener: vi.fn(async () => ({ remove: vi.fn() })),
  hideSplash: vi.fn(async () => undefined),
}))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }))
vi.mock('@capacitor/status-bar', () => ({
  Style: { Dark: 'DARK', Light: 'LIGHT' },
  StatusBar: {
    setStyle: vi.fn(async ({ style }: { style: string }) => { native.status.style = style }),
    setOverlaysWebView: vi.fn(async ({ overlay }: { overlay: boolean }) => { native.status.overlays = overlay }),
    hide: vi.fn(async () => { native.status.visible = false }),
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: native.addListener, getLaunchUrl: vi.fn(async () => undefined) } }))
vi.mock('@capacitor/push-notifications', () => ({ PushNotifications: { addListener: native.addListener } }))
vi.mock('@capacitor/splash-screen', () => ({ SplashScreen: { hide: native.hideSplash } }))
vi.mock('@capacitor/browser', () => ({ Browser: {} }))
vi.mock('@capacitor/keyboard', () => ({ Keyboard: {} }))
vi.mock('@capacitor/share', () => ({ Share: {} }))
vi.mock('../../mobile/src/lib/auth', () => ({ completeAuthCallback: vi.fn(), isAuthCallbackUrl: vi.fn() }))
vi.mock('../../mobile/src/lib/api', () => ({ postJson: vi.fn() }))

import { initializeNative } from '../../mobile/src/lib/native'

describe('IOS-001: native calendar display at startup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    native.status.overlays = config.plugins?.StatusBar?.overlaysWebView ?? false
    native.status.style = config.plugins?.StatusBar?.style ?? ''
    native.status.visible = true
  })

  it('keeps the configured full-screen viewport after startup finishes', async () => {
    expect(config.ios?.contentInset).toBe('never')
    const stop = await initializeNative(vi.fn(), vi.fn())
    expect(native.hideSplash).toHaveBeenCalledOnce()
    expect(native.status.overlays).toBe(true)
    stop()
  })

  it('keeps visible light status icons over the dark calendar', async () => {
    const stop = await initializeNative(vi.fn(), vi.fn())
    // Capacitor DARK describes the surface: UIKit renders lightContent.
    expect(native.status).toMatchObject({ style: 'DARK', visible: true })
    stop()
  })
})
