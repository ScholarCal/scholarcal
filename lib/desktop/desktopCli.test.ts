import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  devBuildOutput, digestMatches, manifestName, parseArgs, parseLatestYml, processRole, selectAsset, supportsQuitForUpdate, verifySha512,
} from '../../packages/scholarcal-desktop-cli/lib/core.mjs'
import { main, quitApp, refreshMacDockTile, swapMacApp } from '../../packages/scholarcal-desktop-cli/lib/cli.mjs'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'

const MAC_YML = `version: 1.2.0
files:
  - url: ScholarCal-1.2.0-arm64.zip
    sha512: AAA=
    size: 100
  - url: ScholarCal-1.2.0-arm64.dmg
    sha512: BBB=
    size: 120
  - url: ScholarCal-1.2.0-x64.zip
    sha512: CCC=
    size: 101
  - url: ScholarCal-1.2.0-x64.dmg
    sha512: DDD=
    size: 121
path: ScholarCal-1.2.0-arm64.zip
sha512: AAA=
releaseDate: '2026-11-19T00:00:00.000Z'
`

describe('scholarcal-desktop CLI parsing (DSK-005)', () => {
  it('TC-DSK-CLI-01: parses commands, flags and values', () => {
    expect(parseArgs([])).toMatchObject({ command: 'help' })
    expect(parseArgs(['status', '--json'])).toMatchObject({ command: 'status', options: { json: true, server: 'https://scholarcal.com' } })
    expect(parseArgs(['update', '--dry-run', '--server=https://preview.example.com/x', '--arch', 'arm64']))
      .toMatchObject({ command: 'update', options: { dryRun: true, server: 'https://preview.example.com', arch: 'arm64' } })
    expect(parseArgs(['dev-install', '../smartcalendar', '--unsigned'])).toMatchObject({ command: 'dev-install', positionals: ['../smartcalendar'], options: { unsigned: true } })
    expect(parseArgs(['restart'], { SCHOLARCAL_URL: 'http://localhost:3001' }).options?.server).toBe('http://localhost:3001')
    expect(parseArgs(['--version'])).toMatchObject({ command: 'version' })
    expect(parseArgs(['update', '--help'])).toMatchObject({ command: 'help' })
  })

  it('TC-DSK-CLI-02: rejects unknown commands, options, missing values and stray arguments', () => {
    expect(parseArgs(['upgrade']).error).toMatch(/Unknown command/)
    expect(parseArgs(['update', '--yolo']).error).toMatch(/Unknown option/)
    expect(parseArgs(['update', '--server']).error).toMatch(/needs a value/)
    expect(parseArgs(['update', '--server', '--json']).error).toMatch(/needs a value/)
    expect(parseArgs(['update', '--server', 'file:///etc']).error).toMatch(/http/)
    expect(parseArgs(['update', '--arch', 'ia32']).error).toMatch(/arch/)
    expect(parseArgs(['dev-install']).error).toMatch(/checkout/)
    expect(parseArgs(['status', 'extra']).error).toMatch(/Unexpected/)
  })

  it('TC-DSK-CLI-03: reads electron-builder manifests', () => {
    const m = parseLatestYml(MAC_YML)
    expect(m.version).toBe('1.2.0')
    expect(m.files).toHaveLength(4)
    expect(m.files[1]).toEqual({ url: 'ScholarCal-1.2.0-arm64.dmg', sha512: 'BBB=', size: 120 })
    expect(m.releaseDate).toBe('2026-11-19T00:00:00.000Z')
    expect(parseLatestYml('version: 1.0.0\npath: a.exe\nsha512: "Q=="\n').files).toEqual([{ url: 'a.exe', sha512: 'Q==' }])
    expect(manifestName('darwin')).toBe('latest-mac.yml')
    expect(manifestName('win32')).toBe('latest.yml')
    expect(manifestName('linux', 'arm64')).toBe('latest-linux-arm64.yml')
  })

  it('TC-DSK-CLI-04: selects the asset for this platform and arch', () => {
    const m = parseLatestYml(MAC_YML)
    expect(selectAsset(m, { platform: 'darwin', arch: 'arm64' })?.url).toBe('ScholarCal-1.2.0-arm64.zip')
    expect(selectAsset(m, { platform: 'darwin', arch: 'x64' })?.url).toBe('ScholarCal-1.2.0-x64.zip')
    expect(selectAsset(m, { platform: 'darwin', arch: 'x64', kind: 'dmg' })?.url).toBe('ScholarCal-1.2.0-x64.dmg')
    const universal = parseLatestYml('version: 1.0.0\nfiles:\n  - url: ScholarCal-1.0.0-universal.zip\n    sha512: U=\n')
    expect(selectAsset(universal, { platform: 'darwin', arch: 'arm64' })?.url).toBe('ScholarCal-1.0.0-universal.zip')
    const armOnly = parseLatestYml('version: 1.0.0\nfiles:\n  - url: ScholarCal-1.0.0-arm64.zip\n    sha512: U=\n')
    expect(selectAsset(armOnly, { platform: 'darwin', arch: 'x64' })).toBeNull()
    const win = parseLatestYml('version: 1.2.0\nfiles:\n  - url: ScholarCal-Setup-1.2.0.exe\n    sha512: W=\n')
    expect(selectAsset(win, { platform: 'win32', arch: 'arm64' })?.url).toBe('ScholarCal-Setup-1.2.0.exe')
    const winSplit = parseLatestYml('version: 1.2.0\nfiles:\n  - url: ScholarCal-Setup-1.2.0-x64.exe\n    sha512: X=\n  - url: ScholarCal-Setup-1.2.0-arm64.exe\n    sha512: A=\n')
    expect(selectAsset(winSplit, { platform: 'win32', arch: 'arm64' })?.url).toBe('ScholarCal-Setup-1.2.0-arm64.exe')
    expect(selectAsset(winSplit, { platform: 'win32', arch: 'x64' })?.url).toBe('ScholarCal-Setup-1.2.0-x64.exe')
  })

  it('TC-DSK-CLI-05: classifies processes and dev build output paths', () => {
    expect(processRole('/Applications/ScholarCal.app/Contents/MacOS/ScholarCal')).toBe('app')
    expect(processRole('/Applications/ScholarCal.app/Contents/MacOS/ScholarCal --scholarcal-companion')).toBe('companion')
    expect(processRole('/Applications/ScholarCal.app/Contents/Frameworks/ScholarCal Helper.app/Contents/MacOS/ScholarCal Helper --type=renderer')).toBeNull()
    expect(processRole('/Applications/ScholarCal Companion.app/Contents/MacOS/ScholarCal Companion')).toBe('standalone-companion')
    expect(devBuildOutput({ platform: 'darwin', arch: 'arm64' })).toBe('dist/mac-arm64/ScholarCal.app')
    expect(devBuildOutput({ platform: 'darwin', arch: 'x64' })).toBe('dist/mac/ScholarCal.app')
    expect(devBuildOutput({ platform: 'win32', arch: 'x64' })).toBe('dist/win-unpacked')
  })
})

describe('checksum verification (DSK-005)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-cli-'))
  const file = join(dir, 'ScholarCal-1.2.0-arm64.zip')
  writeFileSync(file, 'release bytes')
  const b64 = createHash('sha512').update('release bytes').digest('base64')
  const hex = createHash('sha512').update('release bytes').digest('hex')

  it('TC-DSK-CLI-06: accepts the manifest digest (base64 or hex) and rejects anything else', async () => {
    expect((await verifySha512(file, b64)).ok).toBe(true)
    expect((await verifySha512(file, hex)).ok).toBe(true)
    expect((await verifySha512(file, createHash('sha512').update('tampered').digest('base64'))).ok).toBe(false)
    expect(digestMatches(b64, '')).toBe(false)
    expect(digestMatches(b64, undefined)).toBe(false)
  })

  function fakeSys({ body, sha512 }: { body: string; sha512: string }) {
    const logs: string[] = []
    const yml = `version: 1.2.0\nfiles:\n  - url: ScholarCal-1.2.0-arm64.zip\n    sha512: ${sha512}\n`
    const fetch = vi.fn(async (url: string) => {
      if (url.includes('/api/desktop/version')) return Response.json({ latest: '1.2.0', minimum: '1.0.0' })
      if (url.endsWith('/latest-mac.yml')) return new Response(yml)
      if (url.endsWith('/ScholarCal-1.2.0-arm64.zip')) return new Response(body)
      return new Response('', { status: 404 })
    })
    const exec = vi.fn(async () => '')
    return {
      logs, fetch, exec,
      sys: {
        platform: 'darwin', arch: 'arm64', env: {}, home: dir, tmpdir: dir, fetch, fs,
        exec, spawnWait: vi.fn(async () => 0), spawnDetached: vi.fn(), sleep: async () => {},
        log: (...a: unknown[]) => logs.push(a.join(' ')), error: (...a: unknown[]) => logs.push('ERR ' + a.join(' ')),
      },
    }
  }

  it('TC-DSK-CLI-07: update downloads from the feed, verifies, and stops at --dry-run', async () => {
    const f = fakeSys({ body: 'release bytes', sha512: b64 })
    const code = await main(['update', '--dry-run', '--dest', join(dir, 'ScholarCal.app')], f.sys)
    expect(code).toBe(0)
    expect(f.fetch).toHaveBeenCalledWith('https://scholarcal.com/api/desktop/feed/ScholarCal-1.2.0-arm64.zip', expect.anything())
    expect(f.logs.join('\n')).toMatch(/sha512 verified/)
    expect(f.logs.join('\n')).toMatch(/Dry run/)
    expect(f.sys.spawnDetached).not.toHaveBeenCalled()
  })

  it('TC-DSK-CLI-08: a checksum mismatch installs nothing and exits non-zero', async () => {
    const f = fakeSys({ body: 'tampered bytes', sha512: b64 })
    const code = await main(['update', '--dest', join(dir, 'ScholarCal.app')], f.sys)
    expect(code).toBe(1)
    expect(f.logs.join('\n')).toMatch(/Checksum mismatch/)
    expect(f.exec).not.toHaveBeenCalledWith('/usr/bin/ditto', expect.anything())
    expect(f.sys.spawnDetached).not.toHaveBeenCalled()
  })
})

describe('graceful quit and safe replacement (DSK-005)', () => {
  it('TC-DSK-CLI-09: only companions newer than 1.0.1 are sent quitForUpdate; older ones get instructions', async () => {
    expect(supportsQuitForUpdate('1.0.1')).toBe(false)
    expect(supportsQuitForUpdate('1.0.0')).toBe(false)
    expect(supportsQuitForUpdate('1.0.2')).toBe(true)
    expect(supportsQuitForUpdate('1.1.0-beta.1')).toBe(true)
    expect(supportsQuitForUpdate(null)).toBe(false)

    const root = mkdtempSync(join(tmpdir(), 'sc-quit-'))
    const app = join(root, 'ScholarCal.app')
    mkdirSync(join(app, 'Contents'), { recursive: true })
    const plist = (v: string) => writeFileSync(join(app, 'Contents', 'Info.plist'), `<plist><dict><key>CFBundleShortVersionString</key>\n<string>${v}</string></dict></plist>`)
    const companionLine = ` 42 ${app}/Contents/MacOS/ScholarCal --scholarcal-companion`
    const run = async (version: string) => {
      plist(version)
      let polls = 0
      const logs: string[] = []
      const sys = {
        platform: 'darwin', arch: 'arm64', env: {}, home: root, fs, sleep: async () => {},
        exec: vi.fn(async (file: string) => file === 'ps' ? (polls++ < 2 ? companionLine : '') : ''),
        spawnDetached: vi.fn(), log: (...a: unknown[]) => logs.push(a.join(' ')), error: () => {},
      }
      expect(await quitApp(sys, app, { timeoutMs: 1000 })).toBe(true)
      return { sys, logs }
    }
    const modern = await run('1.2.0')
    expect(modern.sys.spawnDetached).toHaveBeenCalledWith(join(app, 'Contents', 'MacOS', 'ScholarCal'), ['--scholarcal-companion'], expect.objectContaining({ input: expect.stringContaining('quitForUpdate') }))
    const legacy = await run('1.0.1')
    expect(legacy.sys.spawnDetached).not.toHaveBeenCalled()
    expect(legacy.logs.join('\n')).toMatch(/Quit companion/)
  })

  it('TC-DSK-CLI-10: a failed copy leaves the installed app untouched; a good copy replaces it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sc-swap-'))
    const dest = join(root, 'ScholarCal.app')
    const source = join(root, 'new', 'ScholarCal.app')
    mkdirSync(dest, { recursive: true }); writeFileSync(join(dest, 'v'), 'old')
    mkdirSync(source, { recursive: true }); writeFileSync(join(source, 'v'), 'new')
    const failing = { fs, exec: vi.fn(async (_f: string, [, to]: string[]) => {
      mkdirSync(to, { recursive: true }); writeFileSync(join(to, 'partial'), 'x')
      throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' })
    }) }
    await expect(swapMacApp(failing, source, dest)).rejects.toThrow(/No space/)
    expect(readFileSync(join(dest, 'v'), 'utf8')).toBe('old')
    expect(existsSync(`${dest}.incoming`)).toBe(false)
    const copying = { fs, exec: vi.fn(async (_f: string, [from, to]: string[]) => { fs.cpSync(from, to, { recursive: true }); return '' }) }
    await swapMacApp(copying, source, dest)
    expect(readFileSync(join(dest, 'v'), 'utf8')).toBe('new')
    expect(existsSync(`${dest}.previous`)).toBe(false)
  })

  it('TC-DSK-CLI-11: an update keeps the installed app folder itself, so the pinned Dock icon still matches it (DSK-014)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sc-swap-'))
    const dest = join(root, 'ScholarCal.app')
    const source = join(root, 'new', 'ScholarCal.app')
    mkdirSync(join(dest, 'Contents'), { recursive: true }); writeFileSync(join(dest, 'Contents', 'v'), 'old'); writeFileSync(join(dest, 'stale'), 'x')
    mkdirSync(join(source, 'Contents'), { recursive: true }); writeFileSync(join(source, 'Contents', 'v'), 'new')
    const folder = fs.statSync(dest).ino
    const copying = { fs, exec: vi.fn(async (_f: string, [from, to]: string[]) => { fs.cpSync(from, to, { recursive: true }); return '' }) }
    await swapMacApp(copying, source, dest)
    expect(fs.statSync(dest).ino).toBe(folder)
    expect(readFileSync(join(dest, 'Contents', 'v'), 'utf8')).toBe('new')
    expect(existsSync(join(dest, 'stale'))).toBe(false)
    expect(existsSync(`${dest}.incoming`)).toBe(false)
    expect(existsSync(`${dest}.previous`)).toBe(false)

    // A swap that cannot complete at all puts the previous app back in the same folder.
    writeFileSync(join(source, 'Contents', 'v'), 'newer')
    const breaking = { ...fs, renameSync: (from: string, to: string) => {
      if (from.startsWith(`${dest}.incoming`)) throw Object.assign(new Error('rename failed'), { code: 'EIO' })
      return fs.renameSync(from, to)
    } }
    await expect(swapMacApp({ fs: breaking, exec: copying.exec }, source, dest)).rejects.toThrow(/rename failed/)
    expect(fs.statSync(dest).ino).toBe(folder)
    expect(readFileSync(join(dest, 'Contents', 'v'), 'utf8')).toBe('new')
    expect(existsSync(`${dest}.incoming`)).toBe(false)
    expect(existsSync(`${dest}.previous`)).toBe(false)

    // Contents that cannot be moved (a bundle another account owns, a link to
    // another volume): the whole folder is replaced instead, so the app still updates.
    const locked = { ...fs, renameSync: (from: string, to: string) => {
      if (from.startsWith(`${dest}/`)) throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
      return fs.renameSync(from, to)
    } }
    await swapMacApp({ fs: locked, exec: copying.exec }, source, dest)
    expect(readFileSync(join(dest, 'Contents', 'v'), 'utf8')).toBe('newer')

    // A swap that breaks after part of the new app was placed still installs the whole new app.
    writeFileSync(join(source, 'Contents', 'v'), 'newest'); writeFileSync(join(source, 'zz-extra'), 'kept')
    let placedOne = false
    const partial = { ...fs, renameSync: (from: string, to: string) => {
      if (from === join(`${dest}.incoming`, 'zz-extra') && !placedOne) { placedOne = true; throw Object.assign(new Error('interrupted'), { code: 'EIO' }) }
      return fs.renameSync(from, to)
    } }
    await swapMacApp({ fs: partial, exec: copying.exec }, source, dest)
    expect(placedOne).toBe(true)
    expect(readFileSync(join(dest, 'Contents', 'v'), 'utf8')).toBe('newest')
    expect(readFileSync(join(dest, 'zz-extra'), 'utf8')).toBe('kept')
    expect(existsSync(`${dest}.incoming`)).toBe(false)
    expect(existsSync(`${dest}.previous`)).toBe(false)
  })

  it('TC-DSK-CLI-12: after an update the pinned Dock tile drops its stale link and ScholarCal recents are removed, nothing else (DSK-014)', async () => {
    type Tile = { url?: string; bundleId?: string; book?: boolean; cleared?: string[] }
    const dest = '/Applications/ScholarCal.app'
    const fakeDock = (dock: { 'persistent-apps': Tile[]; 'recent-apps': Tile[] }) => {
      const calls: string[] = []
      const exec = vi.fn(async (file: string, args: string[]) => {
        if (file.endsWith('defaults') || file.endsWith('killall')) { calls.push(`${file.split('/').pop()} ${args[0]}`); return '' }
        const command = args[1]
        const [, verb, list, index, rest] = /^(Print|Delete) :([a-z-]+):(\d+)(.*)$/.exec(command) ?? []
        const tiles = dock[list as 'persistent-apps']
        const tile = tiles?.[Number(index)]
        if (!tile) throw new Error('Does Not Exist')
        if (verb === 'Delete') {
          if (rest === '') { tiles.splice(Number(index), 1); return '' }
          if (rest === ':tile-data:book' && tile.book) { tile.book = false; return '' }
          if ([':tile-data:file-mod-date', ':tile-data:parent-mod-date', ':GUID'].includes(rest) && tile.book === false && !tile.cleared?.includes(rest)) {
            (tile.cleared ??= []).push(rest); return ''
          }
          throw new Error('Does Not Exist')
        }
        if (rest === ':tile-type') return 'file-tile\n'
        if (rest === ':tile-data:file-data:_CFURLString' && tile.url) return `${tile.url}\n`
        if (rest === ':tile-data:bundle-identifier' && tile.bundleId) return `${tile.bundleId}\n`
        throw new Error('Does Not Exist')
      })
      return { sys: { fs, tmpdir: tmpdir(), exec }, calls }
    }
    const dock = {
      'persistent-apps': [
        { url: 'file:///Applications/X.app/', bundleId: 'com.x', book: true },
        { url: 'file:///Applications/ScholarCal.app/', bundleId: 'com.scholarcal.app', book: true },
        { url: 'file:///Applications/Ram%20Warden.app/', bundleId: 'com.ramwarden', book: true },
      ],
      'recent-apps': [
        { url: 'file:///Applications/ScholarCal.app/', bundleId: 'com.scholarcal.app', book: true },
        { url: 'file:///Applications/Notes.app/', bundleId: 'com.apple.Notes', book: true },
        { url: 'file:///Users/me/build/ScholarCal.app/', bundleId: 'com.scholarcal.app', book: true },
      ],
    }
    const first = fakeDock(dock)
    expect(await refreshMacDockTile(first.sys, dest)).toBe(true)
    expect(dock['persistent-apps'].map(t => t.book)).toEqual([true, false, true])
    expect(dock['persistent-apps'].map(t => t.cleared?.length ?? 0)).toEqual([0, 3, 0])
    expect(dock['persistent-apps']).toHaveLength(3)
    expect(dock['recent-apps'].map(t => t.bundleId)).toEqual(['com.apple.Notes'])
    expect(first.calls).toEqual(['defaults export', 'defaults import', 'killall Dock'])

    // Nothing left to fix: the Dock is not written or restarted again.
    const second = fakeDock(dock)
    expect(await refreshMacDockTile(second.sys, dest)).toBe(false)
    expect(second.calls).toEqual(['defaults export'])

    // The check after relaunch leaves a matching Dock alone, even though the Dock saved a new link.
    dock['persistent-apps'][1].book = true
    const third = fakeDock(dock)
    expect(await refreshMacDockTile(third.sys, dest, { onlyDuplicates: true })).toBe(false)
    expect(dock['persistent-apps'][1].book).toBe(true)
    dock['recent-apps'].push({ url: 'file:///Applications/ScholarCal.app/', bundleId: 'com.scholarcal.app' })
    expect(await refreshMacDockTile(third.sys, dest, { onlyDuplicates: true })).toBe(true)
    expect(dock['recent-apps']).toHaveLength(1)

    // ScholarCal is not pinned: the Dock is the user's, so it is left alone.
    const unpinned = { 'persistent-apps': [{ url: 'file:///Applications/X.app/' }], 'recent-apps': [{ url: 'file:///Applications/ScholarCal.app/', bundleId: 'com.scholarcal.app' }] }
    const fourth = fakeDock(unpinned)
    expect(await refreshMacDockTile(fourth.sys, dest)).toBe(false)
    expect(unpinned['recent-apps']).toHaveLength(1)

    // A Dock that cannot be read never fails the install.
    const broken = { fs, tmpdir: tmpdir(), exec: vi.fn(async () => { throw new Error('defaults failed') }) }
    expect(await refreshMacDockTile(broken, dest)).toBe(false)
  })
})
