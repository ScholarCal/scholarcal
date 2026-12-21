const path = require('node:path')

/**
 * CMP-026: the menu-bar robot starts when the user logs in to the computer and
 * stays there whether or not the ScholarCal window is open (like any menu-bar
 * app). It is registered once an account is signed in to the desktop app (on
 * Free the robot is greyed out, CMP-027) and removed when the account signs out.
 *
 * The robot is the same installed executable started with
 * `--scholarcal-companion --at-login`. macOS login items cannot pass
 * arguments, so on macOS this is a per-user LaunchAgent; on Windows it is the
 * standard Run entry with arguments.
 *
 * DSK-017: a Microsoft Store (AppX) install cannot write the Run entry (its
 * registry writes are virtualized), so its package manifest declares a startup
 * task that starts the robot with the same arguments at every login. The task
 * is on by default and the user turns it off in Task Manager or Settings >
 * Apps > Startup; the app never re-enables it. What the desktop app controls
 * is a marker file in the robot's profile: present while an account is signed
 * in, removed on sign-out. A login launch without it quits at once, so a
 * signed-out Store install starts nothing visible at login, as with the Run entry.
 */
const LABEL = 'com.scholarcal.companion.login'
const AT_LOGIN_ARGS = ['--scholarcal-companion', '--at-login']
// Must match STORE_LOGIN_FILE in companion/store-login.js.
const STORE_LOGIN_FILE = 'start-at-login'

const xml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function launchAgentPlist(execPath) {
  const args = [execPath, ...AT_LOGIN_ARGS].map(arg => `    <string>${xml(arg)}</string>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
`
}

class MacLaunchAgent {
  constructor({ fs, home, execPath }) {
    this.fs = fs
    this.execPath = execPath
    this.file = path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`)
  }
  enable() {
    const body = launchAgentPlist(this.execPath)
    try { if (this.fs.readFileSync(this.file, 'utf8') === body) return } catch {}
    this.fs.mkdirSync(path.dirname(this.file), { recursive: true })
    this.fs.writeFileSync(this.file, body)
  }
  disable() {
    try { this.fs.unlinkSync(this.file) } catch {}
  }
}

class WindowsRunEntry {
  constructor({ app, execPath }) {
    this.app = app
    this.execPath = execPath
  }
  enable() { this.app.setLoginItemSettings({ openAtLogin: true, path: this.execPath, args: AT_LOGIN_ARGS }) }
  disable() { this.app.setLoginItemSettings({ openAtLogin: false, path: this.execPath, args: AT_LOGIN_ARGS }) }
}

class StoreStartupTask {
  constructor({ fs, appData }) {
    this.fs = fs
    this.file = path.join(appData, 'ScholarCal Companion', STORE_LOGIN_FILE)
  }
  enable() {
    if (this.fs.existsSync(this.file)) return
    this.fs.mkdirSync(path.dirname(this.file), { recursive: true })
    this.fs.writeFileSync(this.file, '1')
  }
  disable() {
    try { this.fs.rmSync(this.file, { force: true }) } catch {}
  }
}

/**
 * The login item for this machine, or null where there is none: unpackaged
 * runs (a source checkout must never start itself at login) and platforms
 * without the companion.
 */
function companionLoginItem({ app, platform = process.platform, fs = require('node:fs'), home = require('node:os').homedir(), execPath = process.execPath, windowsStore = Boolean(process.windowsStore) }) {
  if (!app.isPackaged) return null
  if (platform === 'darwin') return new MacLaunchAgent({ fs, home, execPath })
  if (platform === 'win32' && windowsStore) return new StoreStartupTask({ fs, appData: app.getPath('appData') })
  if (platform === 'win32') return new WindowsRunEntry({ app, execPath })
  return null
}

module.exports = { companionLoginItem, launchAgentPlist, AT_LOGIN_ARGS, LABEL, STORE_LOGIN_FILE }
