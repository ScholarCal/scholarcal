import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { ExternalSignIn, PENDING_SIGN_IN_MS, isSignInPageUrl, parseAuthCallbackLink, registerExternalSignIn } = load('./externalSignIn.js')

const ORIGIN = 'https://scholarcal.com'
const AUTHORIZE = 'https://abc.supabase.co/auth/v1/authorize?provider=google&redirect_to=x'

function fakeWindow() {
  return {
    webContents: { getURL: () => `${ORIGIN}/auth/signin` },
    loaded: [] as string[],
    loadURL(url: string) { this.loaded.push(url) },
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  }
}

describe('Mac sign-in runs in the browser (DSK-011)', () => {
  it('TC-DSK-AUTH-07: only a Supabase authorize page over https may be opened', () => {
    expect(isSignInPageUrl(AUTHORIZE)).toBe(true)
    expect(isSignInPageUrl('http://abc.supabase.co/auth/v1/authorize')).toBe(false)
    expect(isSignInPageUrl('https://evil.example/download.dmg')).toBe(false)
    expect(isSignInPageUrl('file:///etc/passwd')).toBe(false)
    expect(isSignInPageUrl('not a url')).toBe(false)
  })

  it('TC-DSK-AUTH-08: reads the OAuth result from the app link and drops anything else', () => {
    const params = parseAuthCallbackLink('scholarcal-desktop://auth/callback?code=c1&provider=google&returnTo=%2Fcalendar&next=https://evil')
    expect(params?.toString()).toBe('code=c1&returnTo=%2Fcalendar&provider=google')
    expect(parseAuthCallbackLink('scholarcal-desktop://auth/callback')).toBeNull()
    expect(parseAuthCallbackLink('scholarcal-desktop://other/callback?code=c1')).toBeNull()
    expect(parseAuthCallbackLink('scholarcal://auth/callback?code=c1')).toBeNull()
    // A returnTo that a URL parser could turn into another origin is dropped.
    for (const bad of ['%2F%2Fevil.example', '%2F%09%2Fevil.example', 'https%3A%2F%2Fevil.example', '%2F%5Cevil.example']) {
      const p = parseAuthCallbackLink(`scholarcal-desktop://auth/callback?code=c1&returnTo=${bad}`)
      expect(p?.get('returnTo')).toBeNull()
      expect(p?.get('code')).toBe('c1')
    }
  })

  it('TC-DSK-AUTH-09: opens sign-in in the browser only for the app page', async () => {
    const openExternal = vi.fn().mockResolvedValue(undefined)
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal, getWindow: () => null, openWindowAt: vi.fn(), isReady: () => true })
    expect(await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)).toBe(true)
    expect(openExternal).toHaveBeenCalledWith(AUTHORIZE)
    expect(await handoff.open('https://evil.example/', AUTHORIZE)).toBe(false)
    expect(await handoff.open(`${ORIGIN}/auth/signin`, 'https://evil.example/x')).toBe(false)
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('TC-DSK-AUTH-10: a returning link finishes sign-in in the app window', async () => {
    const win = fakeWindow()
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal: vi.fn(), getWindow: () => win, openWindowAt: vi.fn(), isReady: () => true })
    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    expect(handoff.receive('scholarcal-desktop://auth/callback?code=c1&provider=google&returnTo=%2Fdashboard')).toBe(true)
    expect(win.loaded).toEqual([`${ORIGIN}/auth/callback?code=c1&returnTo=%2Fdashboard&provider=google`])
    expect(win.focus).toHaveBeenCalled()
    expect(handoff.receive('https://scholarcal.com/x')).toBe(false)
  })

  it('TC-DSK-AUTH-11: a link that reopens the app opens the window on it', async () => {
    const openWindowAt = vi.fn()
    let ready = false
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal: vi.fn(), getWindow: () => null, openWindowAt, isReady: () => ready })
    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    handoff.receive('scholarcal-desktop://auth/callback?code=c2')
    expect(openWindowAt).not.toHaveBeenCalled()
    expect(handoff.takePendingUrl()).toBe(`${ORIGIN}/auth/callback?code=c2`)
    expect(handoff.takePendingUrl()).toBeNull()

    ready = true
    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    handoff.receive('scholarcal-desktop://auth/callback?code=c3')
    expect(openWindowAt).toHaveBeenCalledWith(`${ORIGIN}/auth/callback?code=c3`)
  })

  it('TC-DSK-AUTH-13: an unsolicited or stale link is swallowed, not loaded', async () => {
    const win = fakeWindow()
    let t = 1_000
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal: vi.fn(), getWindow: () => win, openWindowAt: vi.fn(), isReady: () => true, now: () => t })
    expect(handoff.receive('scholarcal-desktop://auth/callback?error=x&returnTo=%2Fdashboard')).toBe(true)
    expect(win.loaded).toEqual([])

    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    t += PENDING_SIGN_IN_MS + 1
    handoff.receive('scholarcal-desktop://auth/callback?code=late')
    expect(win.loaded).toEqual([])

    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    handoff.receive('scholarcal-desktop://auth/callback?code=ok')
    handoff.receive('scholarcal-desktop://auth/callback?code=replay')
    expect(win.loaded).toEqual([`${ORIGIN}/auth/callback?code=ok`])
  })

  it('TC-DSK-AUTH-15: a cancelled first tab does not swallow a retried sign-in', async () => {
    const win = fakeWindow()
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal: vi.fn(), getWindow: () => win, openWindowAt: vi.fn(), isReady: () => true })
    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)
    handoff.receive('scholarcal-desktop://auth/callback?error=access_denied&provider=google')
    handoff.receive('scholarcal-desktop://auth/callback?code=retry&provider=google')
    handoff.receive('scholarcal-desktop://auth/callback?code=replay')
    expect(win.loaded).toEqual([
      `${ORIGIN}/auth/callback?provider=google&error=access_denied`,
      `${ORIGIN}/auth/callback?code=retry&provider=google`,
    ])
  })

  it('TC-DSK-AUTH-14: a dev run that cannot receive the link keeps sign-in in the window', async () => {
    const openExternal = vi.fn()
    const handoff = new ExternalSignIn({ appOrigin: ORIGIN, openExternal, getWindow: () => null, openWindowAt: vi.fn(), isReady: () => true, canReceive: () => false })
    expect(await handoff.open(`${ORIGIN}/auth/signin`, AUTHORIZE)).toBe(false)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('TC-DSK-AUTH-12: wires the link and IPC on macOS only, and ignores other windows', async () => {
    const make = () => {
      const app = Object.assign(new EventEmitter(), {
        isReady: () => true,
        isDefaultProtocolClient: vi.fn(() => false),
        isPackaged: false,
        setAsDefaultProtocolClient: vi.fn(() => true),
      })
      const handlers: Record<string, (...a: unknown[]) => unknown> = {}
      const ipcMain = { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { handlers[ch] = fn } }
      const shell = { openExternal: vi.fn().mockResolvedValue(undefined) }
      return { app, ipcMain, shell, handlers }
    }

    const other = make()
    expect(registerExternalSignIn({ ...other, appOrigin: ORIGIN, getWindow: () => null, openWindowAt: vi.fn(), platform: 'win32' })).toBeNull()
    expect(other.handlers['auth:open-external']).toBeUndefined()

    const mac = make()
    const win = fakeWindow()
    registerExternalSignIn({ ...mac, appOrigin: ORIGIN, getWindow: () => win, openWindowAt: vi.fn(), platform: 'darwin' })
    expect(mac.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('scholarcal-desktop')

    const handler = mac.handlers['auth:open-external']
    expect(await handler({ sender: win.webContents, senderFrame: { url: `${ORIGIN}/auth/signin` } }, AUTHORIZE)).toBe(true)
    expect(await handler({ sender: {}, senderFrame: { url: `${ORIGIN}/auth/signin` } }, AUTHORIZE)).toBe(false)
    expect(mac.shell.openExternal).toHaveBeenCalledTimes(1)

    const dev = make()
    dev.app.setAsDefaultProtocolClient = vi.fn(() => false)
    registerExternalSignIn({ ...dev, appOrigin: ORIGIN, getWindow: () => win, openWindowAt: vi.fn(), platform: 'darwin' })
    expect(await dev.handlers['auth:open-external']({ sender: win.webContents, senderFrame: { url: `${ORIGIN}/auth/signin` } }, AUTHORIZE)).toBe(false)
    expect(dev.shell.openExternal).not.toHaveBeenCalled()

    const event = { preventDefault: vi.fn() }
    mac.app.emit('open-url', event, 'scholarcal-desktop://auth/callback?code=c4')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(win.loaded).toEqual([`${ORIGIN}/auth/callback?code=c4`])
  })
})
