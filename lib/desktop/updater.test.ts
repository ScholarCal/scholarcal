import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const policy = load('../../electron/updatePolicy.js')
const { createUpdater } = load('../../electron/updater.js')

describe('update policy (DSK-003)', () => {
  it('TC-DSK-UPD-01: only packaged mac/win builds and AppImages update in place', () => {
    expect(policy.canAutoUpdate({ platform: 'darwin', isPackaged: true })).toBe(true)
    expect(policy.canAutoUpdate({ platform: 'win32', isPackaged: true })).toBe(true)
    expect(policy.canAutoUpdate({ platform: 'darwin', isPackaged: false })).toBe(false)
    expect(policy.canAutoUpdate({ platform: 'linux', isPackaged: true, env: {} })).toBe(false)
    expect(policy.canAutoUpdate({ platform: 'linux', isPackaged: true, env: { APPIMAGE: '/x.AppImage' } })).toBe(true)
  })

  it('TC-DSK-UPD-02: prompt selection: ready once per version, blocking below minimum, download fallback', () => {
    const prompted = new Set<string>()
    const base = { canAuto: true, failed: false, latest: '1.3.0', prompted }
    expect(policy.nextPrompt({ ...base, status: 'current' })).toBe('none')
    expect(policy.nextPrompt({ ...base, status: 'update_available' })).toBe('none') // downloading quietly
    expect(policy.nextPrompt({ ...base, status: 'update_available', downloadedVersion: '1.3.0' })).toBe('ready')
    prompted.add('ready:1.3.0')
    expect(policy.nextPrompt({ ...base, status: 'update_available', downloadedVersion: '1.3.0' })).toBe('none')
    expect(policy.nextPrompt({ ...base, status: 'update_available', failed: true })).toBe('download')
    expect(policy.nextPrompt({ ...base, status: 'update_available', canAuto: false })).toBe('download')
    expect(policy.nextPrompt({ ...base, status: 'update_required' })).toBe('required-wait')
    expect(policy.nextPrompt({ ...base, status: 'update_required', downloadedVersion: '1.3.0' })).toBe('required-restart')
    expect(policy.nextPrompt({ ...base, status: 'update_required', canAuto: false })).toBe('required-download')
    expect(policy.nextPrompt({ ...base, status: 'update_required', failed: true })).toBe('required-download')
  })

  it('TC-DSK-UPD-03: companion restart requests expire after two minutes', () => {
    expect(policy.isFreshRequest({ action: 'restart', at: 1000 }, 1000 + 60_000)).toBe(true)
    expect(policy.isFreshRequest({ action: 'restart', at: 1000 }, 1000 + 3 * 60_000)).toBe(false)
    expect(policy.isFreshRequest({ action: 'quit', at: 1000 }, 1000)).toBe(false)
    expect(policy.isFreshRequest(null, 1000)).toBe(false)
  })

  it('TC-DSK-UPD-04: the companion is launched the same way launchCompanion.js does', () => {
    expect(policy.companionLaunchArgs({ isPackaged: true, dirname: '/a/electron', join })).toEqual(['--scholarcal-companion'])
    expect(policy.companionLaunchArgs({ isPackaged: false, dirname: '/a/electron', join })).toEqual([join('/a/electron', '..', 'companion'), '--from-scholarcal'])
    expect(policy.CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000)
  })
})

const URLS = { 'mac-arm64': 'https://scholarcal.com/api/desktop/feed/ScholarCal-1.1.0-arm64.dmg', 'win-x64': 'https://scholarcal.com/api/desktop/feed/ScholarCal-Setup-1.1.0.exe' }

function harness({ version = '1.0.0', release = { latest: '1.1.0', minimum: '1.0.0', download_urls: URLS } as any, platform = 'darwin', responses = [] as number[], companion = false } = {}) {
  const appData = mkdtempSync(join(tmpdir(), 'sc-upd-'))
  const app: any = Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => version, getPath: () => appData, quit: vi.fn() })
  if (companion) mkdirSync(join(appData, 'ScholarCal Companion'))
  // A running companion answers on its handoff socket.
  const net = { connect: () => { const socket: any = new EventEmitter(); socket.destroy = () => {}; setTimeout(() => socket.emit(companion ? 'connect' : 'error', new Error('x'))); return socket } }
  const shown: any[] = []
  const dialog = {
    showMessageBox: vi.fn(async (...args: any[]) => {
      shown.push(args.length === 2 ? { parent: true, ...args[1] } : args[0])
      return { response: responses.shift() ?? 1 }
    }),
  }
  const autoUpdater: any = Object.assign(new EventEmitter(), {
    setFeedURL: vi.fn(), checkForUpdates: vi.fn(async () => null), quitAndInstall: vi.fn(),
  })
  const shell = { openExternal: vi.fn(async () => {}) }
  const fetchImpl = vi.fn(async () => Response.json({ release_page: 'https://scholarcal.com/download', ...release }))
  const win = { isDestroyed: () => false }
  const updater = createUpdater({
    app, dialog, shell, autoUpdater, fetchImpl, platform, env: {}, argv: [], origin: 'https://scholarcal.com',
    getWindow: () => win, spawn: vi.fn(), net, setTimer: () => ({ unref() {} }), arch: 'arm64',
    resourcesPath: join(__dirname, '../..'),
  }).start()
  return { app, dialog, shown, autoUpdater, shell, fetchImpl, updater, appData }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('in-app updater (DSK-003)', () => {
  it('TC-DSK-UPD-05: checks the version endpoint and downloads from the server feed', async () => {
    const h = harness()
    await flush()
    expect(h.fetchImpl).toHaveBeenCalledWith('https://scholarcal.com/api/desktop/version?current=1.0.0', expect.anything())
    expect(h.autoUpdater.setFeedURL).toHaveBeenCalledWith({ provider: 'generic', url: 'https://scholarcal.com/api/desktop/feed' })
    expect(h.autoUpdater.autoDownload).toBe(true)
    // Off: quitting installs through onBeforeQuit, which respects the companion.
    expect(h.autoUpdater.autoInstallOnAppQuit).toBe(false)
    expect(h.autoUpdater.checkForUpdates).toHaveBeenCalled()
    expect(h.shown).toHaveLength(0) // nothing to say until the download finishes
  })

  it('TC-DSK-UPD-06: a finished download shows a non-blocking "Update ready — Restart" once; Restart installs', async () => {
    const h = harness({ responses: [0] })
    await flush()
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    expect(h.shown[0].message).toBe('Update ready — Restart')
    expect(h.shown[0].parent).toBeUndefined()
    expect(h.autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true)
    const state = JSON.parse(readFileSync(join(h.appData, 'ScholarCal Updates', 'state.json'), 'utf8'))
    expect(state.installing).toBe(true)
  })

  it('TC-DSK-UPD-07: below minimum the prompt is attached to the window and restarts as soon as the update lands', async () => {
    const h = harness({ version: '0.9.0', release: { latest: '1.1.0', minimum: '1.0.0' }, responses: [0] })
    await flush(); await flush()
    expect(h.shown[0].parent).toBe(true)
    expect(h.shown[0].message).toBe('ScholarCal needs to update')
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    expect(h.autoUpdater.quitAndInstall).toHaveBeenCalled()
  })

  it('TC-DSK-UPD-08: when the in-place update fails, offer the download page instead', async () => {
    const h = harness({ responses: [0] })
    await flush()
    h.autoUpdater.emit('error', new Error('Could not get code signature for running application'))
    await flush(); await flush()
    expect(h.shown[0].buttons).toContain('Download')
    // The current release's installer for this Mac, not the marketing download page.
    expect(h.shell.openExternal).toHaveBeenCalledWith(URLS['mac-arm64'])
  })

  it('TC-DSK-UPD-10: a signature failure after the download withdraws "ready" and offers Download', async () => {
    const h = harness({ responses: [1, 0] })
    await flush()
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    h.autoUpdater.emit('error', new Error('Code signature at URL did not pass validation'))
    await flush(); await flush()
    expect(h.updater.state()).toMatchObject({ downloadedVersion: null, failed: true, installing: false })
    expect(h.shown.map(s => s.buttons[0])).toEqual(['Restart', 'Download'])
    expect(h.shell.openExternal).toHaveBeenCalledWith(URLS['mac-arm64'])
    expect(JSON.parse(readFileSync(join(h.appData, 'ScholarCal Updates', 'state.json'), 'utf8')).ready).toBe(false)
  })

  it('TC-DSK-UPD-11: quitting with a downloaded update installs through the companion-safe path (no relaunch)', async () => {
    const h = harness({ responses: [1] })
    await flush()
    expect(h.autoUpdater.autoInstallOnAppQuit).toBe(false)
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    const event = { preventDefault: vi.fn() }
    h.app.emit('before-quit', event)
    await flush(); await flush()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(h.autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, false)
    // macOS (MacUpdater) ignores quitAndInstall's arguments; this flag is what stops the relaunch.
    expect(h.autoUpdater.autoRunAppAfterInstall).toBe(false)
  })

  it('TC-DSK-UPD-12: closing the app never stops a running companion; the update waits', async () => {
    const h = harness({ responses: [1], companion: true })
    await flush()
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    const event = { preventDefault: vi.fn() }
    h.app.emit('before-quit', event)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(h.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(h.app.quit).toHaveBeenCalled()
    // The second before-quit (from app.quit) is let through.
    const second = { preventDefault: vi.fn() }
    h.app.emit('before-quit', second)
    expect(second.preventDefault).not.toHaveBeenCalled()
  })

  it('TC-DSK-UPD-13: manual downloads use the current release URL for this machine', () => {
    const release = { download_urls: URLS, release_page: 'https://scholarcal.com/download' }
    expect(policy.manualDownloadUrl(release, { platform: 'darwin', arch: 'arm64' })).toBe(URLS['mac-arm64'])
    expect(policy.manualDownloadUrl(release, { platform: 'win32', arch: 'x64' })).toBe(URLS['win-x64'])
    expect(policy.manualDownloadUrl(release, { platform: 'linux', arch: 'x64' })).toBe('https://scholarcal.com/download')
    expect(policy.manualDownloadUrl({ download_urls: { 'mac-x64': 'javascript:alert(1)' } }, { platform: 'darwin', arch: 'x64' })).toBeNull()
    expect(policy.manualDownloadUrl(null, { platform: 'darwin', arch: 'x64' })).toBeNull()
  })

  it('TC-DSK-UPD-09: a fresh companion "Restart to update" request installs the downloaded update', async () => {
    const h = harness({ responses: [1] })
    await flush()
    h.autoUpdater.emit('update-downloaded', { version: '1.1.0' })
    await flush(); await flush()
    expect(h.autoUpdater.quitAndInstall).not.toHaveBeenCalled() // the user chose Later
    const dir = join(h.appData, 'ScholarCal Updates')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'request.json'), JSON.stringify({ action: 'restart', at: Date.now() }))
    h.updater.pollRequests()
    await flush(); await flush()
    expect(existsSync(join(dir, 'request.json'))).toBe(false)
    expect(h.autoUpdater.quitAndInstall).toHaveBeenCalled()
  })
})
