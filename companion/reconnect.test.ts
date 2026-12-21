import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const { isSignedOutNavigation, desktopAppPath } = load('./reconnect.js')
const origin = 'https://scholarcal.com'

describe('signed-out companion (CMP-012)', () => {
  it('TC-CMP-RECON-01: a redirect away from /companion means the session is gone', () => {
    expect(isSignedOutNavigation('https://scholarcal.com/auth/signin?redirect=%2Fcompanion', origin)).toBe(true)
    expect(isSignedOutNavigation('https://scholarcal.com/', origin)).toBe(true)
    expect(isSignedOutNavigation('https://scholarcal.com/companion', origin)).toBe(false)
    expect(isSignedOutNavigation('https://scholarcal.com/companion?x=1', origin)).toBe(false)
    expect(isSignedOutNavigation('https://scholarcal.com/companionship', origin)).toBe(true)
    expect(isSignedOutNavigation('file:///Applications/x/reconnect.html', origin)).toBe(false)
    expect(isSignedOutNavigation('not a url', origin)).toBe(false)
    expect(desktopAppPath('darwin', (p: string) => p === '/Applications/ScholarCal.app')).toBe('/Applications/ScholarCal.app')
    expect(desktopAppPath('darwin', () => false)).toBeNull()
    // Windows: the NSIS per-user (or per-machine) install; nothing on Linux or when not installed.
    const win = 'C:\\Users\\e\\AppData\\Local\\Programs\\ScholarCal\\ScholarCal.exe'
    expect(desktopAppPath('win32', (p: string) => p === win, { LOCALAPPDATA: 'C:\\Users\\e\\AppData\\Local' })).toBe(win)
    expect(desktopAppPath('win32', () => false, { LOCALAPPDATA: 'C:\\x', ProgramFiles: 'C:\\Program Files' })).toBeNull()
    expect(desktopAppPath('linux', () => true)).toBeNull()
  })

  it('TC-CMP-RECON-02: the panel shows a local Reconnect page, never the web sign-in form, and the desktop re-pairs on focus', () => {
    const main = readFileSync(resolve(__dirname, 'main.js'), 'utf8')
    expect(main).toContain("contents.on('did-navigate', signedOut)")
    expect(main).toContain("contents.on('did-navigate-in-page', signedOut)")
    expect(main).toMatch(/function showReconnect\(\) \{\s+rememberAccount\(undefined\)\s+(\/\/[^\n]*\s+)*void host\.loadFile\(reconnectPage\)/)
    expect(main).toContain("if (event.sender !== contents || !contents.getURL().startsWith('file:')) return")
    // Before the tray exists nothing else could open the panel, so Reconnect shows itself then.
    expect(main).toContain('if (!companion?.ready?.() && !host.isDestroyed() && !host.isVisible()) host.showInactive()')
    expect(main).toContain("else void shell.openExternal(origin + '/dashboard')")
    const page = readFileSync(resolve(__dirname, 'reconnect.html'), 'utf8')
    expect(page).toContain("script-src 'self'")
    expect(page).not.toMatch(/<form|password|Sign in with/i)
    const launcher = readFileSync(resolve(__dirname, '../electron/launchCompanion.js'), 'utf8')
    expect(launcher).toMatch(/win\.on\('focus', \(\) => \{\s+if \(!account \|\| pairing \|\| Date\.now\(\) - lastSync < REPAIR_INTERVAL_MS\) return/)
  })

  it('TC-CMP-RECON-03: the sign-in page hides its fixed logo header on short viewports such as the companion panel', () => {
    const signin = readFileSync(resolve(__dirname, '../app/auth/signin/page.tsx'), 'utf8')
    expect(signin).toMatch(/<header className="fixed [^"]*\[@media\(max-height:640px\)\]:hidden"/)
  })
})
