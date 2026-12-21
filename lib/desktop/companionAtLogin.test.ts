import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { companionLoginItem, AT_LOGIN_ARGS } = load('../../electron/companionAtLogin.js')
const source = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8')

describe('robot starts at login (CMP-026)', () => {
  it('TC-CMP-026-01 macOS: a LaunchAgent starts the installed app as the companion at login, and signing out removes it', () => {
    const home = mkdtempSync(join(tmpdir(), 'login-'))
    const item = companionLoginItem({ app: { isPackaged: true }, platform: 'darwin', fs, home, execPath: '/Applications/ScholarCal.app/Contents/MacOS/ScholarCal' })
    item.enable()
    const plist = readFileSync(join(home, 'Library/LaunchAgents/com.scholarcal.companion.login.plist'), 'utf8')
    expect(plist).toContain('<string>/Applications/ScholarCal.app/Contents/MacOS/ScholarCal</string>')
    expect(plist).toContain('<string>--scholarcal-companion</string>')
    expect(plist).toContain('<string>--at-login</string>')
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/)
    expect(plist).not.toContain('KeepAlive')
    item.enable() // idempotent
    item.disable()
    expect(existsSync(join(home, 'Library/LaunchAgents/com.scholarcal.companion.login.plist'))).toBe(false)
    item.disable() // already gone is fine
  })

  it('TC-CMP-026-02 Windows uses the Run entry with the companion arguments; a source checkout never registers itself', () => {
    const app = { isPackaged: true, setLoginItemSettings: vi.fn() }
    const item = companionLoginItem({ app, platform: 'win32', execPath: 'C:\\ScholarCal.exe' })
    item.enable()
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: true, path: 'C:\\ScholarCal.exe', args: AT_LOGIN_ARGS })
    item.disable()
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith(expect.objectContaining({ openAtLogin: false }))
    expect(companionLoginItem({ app: { isPackaged: false }, platform: 'darwin' })).toBeNull()
    expect(companionLoginItem({ app: { isPackaged: true }, platform: 'linux' })).toBeNull()
  })

  it('TC-CMP-026-03 the desktop registers the login item for any signed-in account (Free greyed) and removes it on sign-out; a login launch reads no handoff', () => {
    const launcher = source('electron/launchCompanion.js')
    expect(launcher).toContain('if (answer?.skip === true) { atLogin(true); return }')
    expect(launcher).toMatch(/atLogin\(free\)\s*\n\s*launch\(free \? \{ locked: true \} : \{ disconnect: true \}\)/)
    expect(launcher).toMatch(/child\.stdin\.write\(JSON\.stringify\(\{ code: payload\.code \}\) \+ '\\n'\)\s*\n\s*atLogin\(true\)/)
    expect(launcher).toContain('if (!id) { atLogin(false); launch({ disconnect: true }) }')
    const main = source('companion/main.js')
    expect(main).toContain("if (!atLogin && (process.argv.includes('--scholarcal-companion')")
    expect(main).toContain("show: !currentAccount && !process.argv.includes('--at-login')")
  })

  it('TC-CMP-026-04 a login launch remembers its account, so opening the desktop app mid-recording does not stop it', () => {
    const main = source('companion/main.js')
    // Written only after a redeemed handoff, cleared on sign-out, Free, failed redemption or an expired session.
    expect(main).toMatch(/rememberAccount\(payload\.userId\)/)
    expect((main.match(/rememberAccount\(undefined\)/g) ?? []).length).toBeGreaterThanOrEqual(4)
    expect(main).toMatch(/if \(atLoginLaunch\) \{\s*try \{ currentAccount = require\('node:fs'\)\.readFileSync\(accountFile/)
    expect(main).toContain("const connectedTo = userId => currentAccount === userId && Boolean(host) && (Boolean(companion?.ready?.()) || recordingActive())")
    // The same rule decides both whether to accept a handoff and whether to redeem its code.
    expect(main).toContain("if (connectedTo(userId)) return 'skip'")
    expect(main).toContain('if (connectedTo(payload.userId)) return')
    expect(main).not.toContain('currentAccount === payload.userId && host')
    expect(source('companion/controller.js')).toContain('const recordingActive = () => recording || busy')
  })

  it('TC-CMP-026-05 an expired session at login waits behind the standby robot, and closing Reconnect keeps the robot', () => {
    const main = source('companion/main.js')
    expect(main).toMatch(/host\.loadFile\(reconnectPage\)\.then\(\(\) => \{\s*if \(atLoginLaunch\) return/)
    expect(main).toContain("else if (action === 'close') host.hide()")
  })
})
