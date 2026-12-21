import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { appBundlePath, hideFromDock, reopenAction, launchDesktopWindow } = load('./reopen.js')

describe('opening ScholarCal while only the companion runs (DSK-012)', () => {
  it('TC-DSK-012-3: on an installed Mac app, reopening opens the main window, not the dropdown', () => {
    const bundled = ['/Applications/ScholarCal.app/Contents/MacOS/ScholarCal', '--scholarcal-companion']
    expect(reopenAction({ packaged: true, platform: 'darwin', argv: bundled })).toBe('desktop-window')
    expect(reopenAction({ packaged: true, platform: 'darwin', argv: [...bundled, '--at-login'] })).toBe('desktop-window')
    expect(reopenAction({ packaged: false, platform: 'darwin', argv: bundled })).toBe('companion-panel')
    expect(reopenAction({ packaged: true, platform: 'win32', argv: bundled })).toBe('companion-panel')
  })

  it('TC-DSK-012-6: the standalone robot keeps opening the installed app or the dashboard', () => {
    const standalone = ['/Applications/ScholarCal Companion.app/Contents/MacOS/ScholarCal Companion']
    expect(reopenAction({ packaged: true, platform: 'darwin', argv: standalone })).toBe('companion-panel')
  })

  it('TC-DSK-012-4: the main window app starts in window mode, detached from the companion', () => {
    const child = { once: vi.fn(), unref: vi.fn() }
    const spawn = vi.fn(() => child)
    launchDesktopWindow({ spawn, execPath: '/Applications/ScholarCal.app/Contents/MacOS/ScholarCal' })
    expect(appBundlePath('/Applications/ScholarCal.app/Contents/MacOS/ScholarCal')).toBe('/Applications/ScholarCal.app')
    // Opened through macOS so the Dock shows the pinned ScholarCal icon, not a second one.
    expect(spawn).toHaveBeenCalledWith('/usr/bin/open', ['-n', '/Applications/ScholarCal.app'], { detached: true, stdio: 'ignore' })
    expect(child.unref).toHaveBeenCalled()
  })

  it('TC-DSK-012-5: the companion routes app reopen and "Open ScholarCal" through the reopen rule', () => {
    const main = readFileSync(resolve(__dirname, 'main.js'), 'utf8')
    expect(main).toMatch(/app\.on\('activate', \(\) => \{\s*hideFromDock\(app\)\s*if \(reopenAction\(/)
    expect(main).toMatch(/function openDesktopApp\(\) \{[\s\S]*?launchDesktopWindow\(/)
  })
})

describe('one ScholarCal icon in the Dock (DSK-013)', () => {
  const read = (file: string) => readFileSync(resolve(__dirname, file), 'utf8')

  it('TC-DSK-013-1: the companion hides its Dock icon at startup, when ready and on reopen', () => {
    const hide = vi.fn()
    hideFromDock({ dock: { hide } })
    expect(hide).toHaveBeenCalledTimes(1)
    expect(() => hideFromDock({})).not.toThrow()
    expect(() => hideFromDock({ dock: { hide: () => { throw new Error('early') } } })).not.toThrow()
    const main = read('main.js')
    const name = main.indexOf("app.setName('ScholarCal Companion')")
    const first = main.indexOf('hideFromDock(app)')
    expect(first).toBeGreaterThan(name)
    expect(first).toBeLessThan(main.indexOf('let host'))
    expect(main).toMatch(/app\.whenReady\(\)\.then\(\(\) => hideFromDock\(app\)\)/)
    expect(main).toMatch(/app\.on\('activate', \(\) => \{\s*hideFromDock\(app\)/)
  })

  it('TC-DSK-013-2: the installed app keeps the bundle Dock icon; only development sets one', () => {
    const main = read('../electron/main.js')
    expect(main).toMatch(/app\.dock && !app\.isPackaged\) \{\s*try \{ app\.dock\.setIcon\(appIcon\)/)
  })
})
