import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

const { LockedTray, PlanLock } = createRequire(import.meta.url)('./locked-tray.js')

function harness(platform = 'darwin') {
  const trays: any[] = []
  const actions = { onUpgrade: vi.fn(), onOpenApp: vi.fn(), onQuit: vi.fn() }
  const lockedTray = new LockedTray({
    platform,
    Tray: class extends EventEmitter {
      destroyed = false; popUpContextMenu = vi.fn()
      constructor(public image: any) { super(); trays.push(this) }
      setToolTip() {} destroy() { this.destroyed = true }
    },
    Menu: { buildFromTemplate: (items: any[]) => ({ items }) },
    nativeImage: { createFromPath: (file: string) => ({ file, template: false, setTemplateImage(v: boolean) { this.template = v } }) },
    ...actions,
  })
  return { lockedTray, trays, actions }
}

describe('greyed robot on Free (CMP-027)', () => {
  it('TC-CMP-027-01 shows a greyed robot whose menu only offers upgrade, open ScholarCal and quit', () => {
    const { lockedTray, trays, actions } = harness()
    lockedTray.show()
    lockedTray.show()
    expect(trays).toHaveLength(1)
    expect(trays[0].image.file).toMatch(/robotLockedTemplate\.png$/)
    expect(trays[0].image.template).toBe(true)
    trays[0].emit('click')
    const items = trays[0].popUpContextMenu.mock.calls.at(-1)[0].items
    expect(items[0]).toMatchObject({ label: 'Desktop companion is included with Plus and Pro', enabled: false })
    expect(items.filter((item: any) => item.label).map((item: any) => item.label)).toEqual([
      'Desktop companion is included with Plus and Pro', 'Upgrade…', 'Open ScholarCal', 'Quit companion',
    ])
    items[1].click(); items[2].click(); items[4].click()
    expect(actions.onUpgrade).toHaveBeenCalled()
    expect(actions.onOpenApp).toHaveBeenCalled()
    expect(actions.onQuit).toHaveBeenCalled()
    lockedTray.hide()
    expect(trays[0].destroyed).toBe(true)
    expect(lockedTray.shown).toBe(false)
    expect(harness('win32').lockedTray.show() ?? true).toBe(true)
  })

  it('TC-CMP-027-02 the Free state is remembered for login launches and cleared by an upgrade or sign-out', () => {
    const lock = new PlanLock({ fs, profile: mkdtempSync(join(tmpdir(), 'lock-')) })
    expect(lock.locked).toBe(false)
    lock.set(true)
    expect(lock.locked).toBe(true)
    lock.set(false)
    expect(lock.locked).toBe(false)
    const main = readFileSync(resolve(__dirname, 'main.js'), 'utf8')
    expect(main).toMatch(/if \(payload\?\.locked\) \{[\s\S]*?planLock\.set\(true\)[\s\S]*?lockedTray\.show\(\)/)
    expect(main).toContain('if (!payload?.code && planLock.locked) { lockedTray.show(); return }')
    expect(main).toContain("app.on('window-all-closed', () => { if (!lockedTray.shown) app.quit() })")
    expect(main).toContain("onUpgrade: () => void shell.openExternal(origin + '/pricing')")
  })

  it('TC-CMP-027-03 after a downgrade the next desktop handoff is not skipped while the robot is on standby, so it turns grey', () => {
    const main = readFileSync(resolve(__dirname, 'main.js'), 'utf8')
    // Skip only when the paid robot is up (or a recording must be protected); otherwise the server decides.
    expect(main).toContain("const connectedTo = userId => currentAccount === userId && Boolean(host) && (Boolean(companion?.ready?.()) || recordingActive())")
    // The same rule decides both whether to accept a handoff and whether to redeem its code.
    expect(main).toContain("if (connectedTo(userId)) return 'skip'")
    expect(main).toContain('if (connectedTo(payload.userId)) return')
    expect(main).not.toContain('currentAccount === payload.userId && host')
  })
})
