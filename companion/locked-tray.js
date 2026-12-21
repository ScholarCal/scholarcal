const path = require('node:path')

/**
 * CMP-027: on the Free plan the robot still sits in the menu bar, greyed out.
 * The desktop companion is a Plus and Pro feature, so the icon only offers to
 * upgrade, open ScholarCal or quit. Nothing else runs: no page, no overlay,
 * no network. The free state is remembered in the companion's own profile so
 * a login launch shows the greyed robot without asking the server.
 */
class LockedTray {
  constructor({ Tray, Menu, nativeImage, platform = process.platform, onUpgrade, onOpenApp, onQuit }) {
    this.deps = { Tray, Menu, nativeImage, platform }
    this.actions = { onUpgrade, onOpenApp, onQuit }
    this.tray = null
  }

  get shown() { return Boolean(this.tray) }

  menu() {
    const { onUpgrade, onOpenApp, onQuit } = this.actions
    return this.deps.Menu.buildFromTemplate([
      { label: 'Desktop companion is included with Plus and Pro', enabled: false },
      { label: 'Upgrade…', click: onUpgrade },
      { label: 'Open ScholarCal', click: onOpenApp },
      { type: 'separator' },
      // DEV-014/025: verified machines and the agent connection are on every plan.
      ...require('./agents').menuItems(),
      { label: 'Quit companion', click: onQuit },
    ])
  }

  show() {
    if (this.tray) return
    const { Tray, nativeImage, platform } = this.deps
    const mac = platform === 'darwin'
    const icon = nativeImage.createFromPath(path.join(__dirname, mac ? 'robotLockedTemplate.png' : 'robotLocked.png'))
    if (mac) icon.setTemplateImage(true)
    this.tray = new Tray(icon)
    this.tray.setToolTip('ScholarCal companion: included with Plus and Pro')
    const pop = () => this.tray?.popUpContextMenu(this.menu())
    this.tray.on('click', pop)
    this.tray.on('right-click', pop)
  }

  hide() {
    this.tray?.destroy()
    this.tray = null
  }
}

/** The remembered "this account is on Free" flag, kept beside the companion's session. */
class PlanLock {
  constructor({ fs, profile }) {
    this.fs = fs
    this.file = path.join(profile, 'plan-locked')
  }
  get locked() { return this.fs.existsSync(this.file) }
  set(on) {
    try {
      if (on) this.fs.writeFileSync(this.file, '1')
      else this.fs.rmSync(this.file, { force: true })
    } catch { /* best effort */ }
  }
}

module.exports = { LockedTray, PlanLock }
