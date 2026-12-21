import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const Module = load('node:module')
const childProcess = load('node:child_process')

// The desktop app starts the companion with child_process.spawn. On Windows,
// `windowsHide: true` puts SW_HIDE in the child's STARTUPINFO, and Windows
// applies it to the first plain window the companion shows: the "Add this
// computer to your ScholarCal machines?" message box was created invisible,
// the companion waited on it forever, and the menu's "Add this computer…"
// then did nothing (DEV-023, Windows, 2026-12-07).
function launchWith(platform: string) {
  const spawned: Array<{ args: string[]; options: Record<string, unknown> }> = []
  const ipcMain = new EventEmitter() as EventEmitter & { off: EventEmitter['off'] }
  const fakeElectron = { app: { isPackaged: true, getPath: () => '/tmp' }, ipcMain }
  const realLoad = Module._load
  const realSpawn = childProcess.spawn
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  Module._load = function (request: string, ...rest: unknown[]) {
    if (request === 'electron') return fakeElectron
    if (request === './companionAtLogin') return { companionLoginItem: () => ({ enable() {}, disable() {} }) }
    return realLoad.call(this, request, ...rest)
  }
  childProcess.spawn = (_cmd: string, args: string[], options: Record<string, unknown>) => {
    spawned.push({ args, options })
    const child = new EventEmitter() as any
    child.stdin = Object.assign(new EventEmitter(), { end() {}, write() {} })
    child.stdout = new EventEmitter()
    child.unref = () => {}
    child.kill = () => {}
    return child
  }
  Object.defineProperty(process, 'platform', { value: platform })
  const restore = () => {
    Module._load = realLoad
    childProcess.spawn = realSpawn
    Object.defineProperty(process, 'platform', realPlatform)
  }
  try {
    const path = load.resolve('../electron/launchCompanion.js')
    delete load.cache[path]
    const { registerCompanionLauncher } = load(path)
    const frame = { url: 'https://scholarcal.com/dashboard' }
    const webContents = { mainFrame: frame, session: { fetch: async () => ({ ok: false }) } }
    const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
    registerCompanionLauncher(win, 'https://scholarcal.com/dashboard')
    // The signed-in page reports its account; the launcher starts the companion.
    ipcMain.emit('companion:account', { sender: webContents, senderFrame: frame }, 'user-1')
  } finally { restore() }
  return spawned
}

describe('desktop app launching the companion (DEV-023)', () => {
  afterEach(() => { delete load.cache[load.resolve('../electron/launchCompanion.js')] })

  it('TC-DEV-023-CMP-04: on Windows the companion is not started hidden, so its dialogs can be seen', () => {
    const spawned = launchWith('win32')
    expect(spawned.length).toBeGreaterThan(0)
    for (const { args, options } of spawned) {
      expect(args).toContain('--scholarcal-companion')
      expect(options.windowsHide).not.toBe(true)
    }
  })
})
