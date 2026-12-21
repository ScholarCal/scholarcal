import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const updates = load('../../companion/updates.js')

afterEach(() => updates.stop())

function setup({ argv = ['--scholarcal-companion'], packaged = true, version = '1.0.0' } = {}) {
  const appData = mkdtempSync(join(tmpdir(), 'sc-cmp-'))
  const app = { isPackaged: packaged, getPath: () => appData, getVersion: () => version }
  const spawn = vi.fn(() => ({ once() {}, unref() {} }))
  const dir = join(appData, 'ScholarCal Updates')
  mkdirSync(dir, { recursive: true })
  const write = (state: object) => writeFileSync(join(dir, 'state.json'), JSON.stringify(state))
  return { app, spawn, dir, write, argv }
}

describe('companion "Restart to update" (DSK-004)', () => {
  it('TC-DSK-CMP-01: shows the item only in the bundled companion once an update is downloaded', () => {
    const s = setup()
    s.write({ ready: false, pid: process.pid })
    updates.start({ app: s.app, spawn: s.spawn, argv: s.argv })
    expect(updates.menuItems()).toEqual([])
    const changed = vi.fn()
    updates.onChange(changed)
    s.write({ ready: true, version: '1.1.0', pid: process.pid })
    updates.refresh()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(updates.menuItems()[0].label).toBe('Restart to update (1.1.0)')
    expect(updates.itemsFor({ ready: true, version: '1.1.0' }, { bundled: false })).toEqual([])
    expect(updates.itemsFor({ ready: true, version: '1.1.0' }, { bundled: true, current: '1.1.0' })).toEqual([])
  })

  it('TC-DSK-CMP-02: with the desktop app running, the click asks it to install', () => {
    const s = setup()
    s.write({ ready: true, version: '1.1.0', pid: process.pid })
    updates.start({ app: s.app, spawn: s.spawn, argv: s.argv, now: () => 42 })
    updates.menuItems()[0].click()
    expect(JSON.parse(readFileSync(join(s.dir, 'request.json'), 'utf8'))).toEqual({ action: 'restart', at: 42 })
    expect(s.spawn).not.toHaveBeenCalled()
  })

  it('TC-DSK-CMP-03: with the desktop app closed, the click starts it in install mode', () => {
    const s = setup()
    s.write({ ready: true, version: '1.1.0', pid: 999999 })
    const kill = vi.fn(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }) })
    updates.start({ app: s.app, spawn: s.spawn, argv: s.argv, kill })
    updates.menuItems()[0].click()
    expect(s.spawn).toHaveBeenCalledWith(process.execPath, ['--scholarcal-update'], expect.objectContaining({ detached: true }))
    expect(existsSync(join(s.dir, 'request.json'))).toBe(false)
  })

  it('TC-DSK-CMP-04: the companion quits for an update only after settling its recording', () => {
    const main = readFileSync(join(__dirname, '../../companion/main.js'), 'utf8')
    expect(main).toMatch(/if \(payload\?\.quitForUpdate\) \{ await companion\?\.finishRecording\(\); app\.quit\(\); return \}/)
    expect(main).toContain("require('./updates').start({ app })")
  })
})
