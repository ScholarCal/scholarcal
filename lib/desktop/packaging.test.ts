import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderCask } from '../../packaging/homebrew/generate-cask.mjs'
import { renderWingetManifests } from '../../packaging/winget/generate-manifest.mjs'
import { bumpRelease } from '../../packaging/bump-desktop-release.mjs'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

describe('Homebrew cask (DSK-006)', () => {
  it('TC-DSK-PKG-01: renders per-arch dmgs from the feed with auto_updates, app and zap', () => {
    const cask = renderCask({ version: '1.2.0', arm64Sha256: A, x64Sha256: B })
    expect(cask).toContain('cask "scholarcal" do')
    expect(cask).toContain('arch arm: "arm64", intel: "x64"')
    expect(cask).toContain('version "1.2.0"')
    expect(cask).toContain(`sha256 arm:   "${A}",`)
    expect(cask).toContain(`intel: "${B}"`)
    expect(cask).toContain('url "https://scholarcal.com/api/desktop/feed/ScholarCal-#{version}-#{arch}.dmg"')
    expect(cask).toContain('auto_updates true')
    expect(cask).toContain('app "ScholarCal.app"')
    expect(cask).toMatch(/zap trash: \[[\s\S]*Application Support\/ScholarCal"/)
    expect(cask).toContain('url "https://scholarcal.com/api/desktop/version"')
    expect(cask.trim().endsWith('end')).toBe(true)
  })

  it('TC-DSK-PKG-02: refuses values that could break out of the Ruby strings', () => {
    expect(() => renderCask({ version: '1.2.0"; system("x', arm64Sha256: A, x64Sha256: B })).toThrow()
    expect(() => renderCask({ version: '1.2.0', arm64Sha256: 'abc', x64Sha256: B })).toThrow()
    expect(() => renderCask({ version: '1.2.0', arm64Sha256: A, x64Sha256: B, feedUrl: 'http://insecure.example' })).toThrow()
  })
})

describe('winget manifests (DSK-006)', () => {
  it('TC-DSK-PKG-03: version, installer and locale manifests for the NSIS installer', () => {
    const files = renderWingetManifests({ version: '1.2.0', sha256: A, releaseDate: '2026-11-19' })
    const names = Object.keys(files)
    expect(names).toEqual([
      'manifests/s/ScholarCal/ScholarCal/1.2.0/ScholarCal.ScholarCal.yaml',
      'manifests/s/ScholarCal/ScholarCal/1.2.0/ScholarCal.ScholarCal.installer.yaml',
      'manifests/s/ScholarCal/ScholarCal/1.2.0/ScholarCal.ScholarCal.locale.en-US.yaml',
    ])
    const installer = files[names[1]]
    expect(installer).toContain('InstallerType: nullsoft')
    expect(installer).toContain('Silent: /S')
    expect(installer).toContain('InstallerUrl: https://scholarcal.com/api/desktop/feed/ScholarCal-Setup-1.2.0.exe')
    expect(installer).toContain(`InstallerSha256: ${A.toUpperCase()}`)
    expect(installer).toContain('Architecture: arm64')
    expect(installer).toContain('ReleaseDate: 2026-11-19')
    for (const content of Object.values(files)) expect(content).toContain('ManifestVersion: 1.6.0')
    expect(() => renderWingetManifests({ version: 'x', sha256: A })).toThrow()
    expect(() => renderWingetManifests({ version: '1.2.0', sha256: 'zz' })).toThrow()
  })
})

describe('release workflow (DSK-007)', () => {
  it('TC-DSK-PKG-05: older tags never roll the tap or main back; overlapping tags never cancel each other', () => {
    const wf = readFileSync(join(__dirname, '../../.github/workflows/desktop-release.yml'), 'utf8')
    // A shared concurrency group keeps only one pending job, so a third tag would cancel the second's finalize.
    expect(wf).not.toContain('group: desktop-release-finalize')
    const tap = wf.slice(wf.indexOf('- name: Update the Homebrew tap'), wf.indexOf('- name: Bump the desktop version on main'))
    expect(tap).toContain('for attempt in 1 2 3; do')
    expect(tap).toContain('compareVersions(process.env.VERSION, process.env.TAP_VERSION)')
    expect(tap).toContain('not updating')
    expect(wf).toMatch(/- name: Update the Homebrew tap\n\s*if: steps\.newest\.outputs\.newest == 'true'/)
    expect(wf).toMatch(/- name: Bump the desktop version on main\n\s*if: steps\.newest\.outputs\.newest == 'true'/)
    expect(wf).toContain('--arm64 --x64 --publish always')
    expect(wf).toContain('latest-mac.yml')
  })
})

describe('release.json bump (DSK-007)', () => {
  it('TC-DSK-PKG-04: latest only moves forward; minimum only when asked and never past latest', () => {
    const current = { latest: '1.2.0', minimum: '1.0.0', notes: 'n' }
    expect(bumpRelease(current, { version: '1.3.0' })).toEqual({ latest: '1.3.0', minimum: '1.0.0', notes: 'n' })
    expect(bumpRelease(current, { version: '1.1.0' }).latest).toBe('1.2.0')
    expect(bumpRelease(current, { version: '1.3.0', minimum: '1.3.0' }).minimum).toBe('1.3.0')
    expect(bumpRelease(current, { version: '1.3.0', minimum: '0.9.0' }).minimum).toBe('1.0.0')
    expect(() => bumpRelease(current, { version: '1.3.0', minimum: '2.0.0' })).toThrow()
    expect(() => bumpRelease(current, { version: '1.3.0-beta.1' })).toThrow()
  })
})

function sh() {
  for (const candidate of ['sh', 'C:/Program Files/Git/usr/bin/sh.exe', 'C:/Program Files/Git/bin/sh.exe']) {
    try { execFileSync(candidate, ['-c', 'exit 0']); return candidate } catch {}
  }
  return null
}
const shell = sh()

describe.skipIf(!shell)('install.sh (DSK-006)', () => {
  const script = join(__dirname, '../../public/install.sh').replace(/\\/g, '/')
  const run = (snippet: string, input: string) => execFileSync(shell!, ['-c', `. "${script}"; ${snippet}`], {
    input, env: { ...process.env, SCHOLARCAL_INSTALL_SOURCE_ONLY: '1' }, encoding: 'utf8',
  }).trim()
  const yml = `version: 1.2.0
files:
  - url: ScholarCal-1.2.0-arm64.zip
    sha512: AAA=
  - url: ScholarCal-1.2.0-arm64.dmg
    sha512: BBB+/=
  - url: ScholarCal-1.2.0-x64.dmg
    sha512: 'DDD='
path: ScholarCal-1.2.0-arm64.zip
sha512: AAA=
`

  it('TC-DSK-SH-01: picks the dmg and its sha512 for this Mac from latest-mac.yml', () => {
    expect(run('pick_asset arm64', yml)).toBe('ScholarCal-1.2.0-arm64.dmg BBB+/=')
    expect(run('pick_asset x64', yml)).toBe('ScholarCal-1.2.0-x64.dmg DDD=')
    expect(run('manifest_version', yml)).toBe('1.2.0')
    const universal = 'version: 1.0.0\nfiles:\n  - url: ScholarCal-1.0.0-universal.dmg\n    sha512: U=\n'
    expect(run('pick_asset x64', universal)).toBe('ScholarCal-1.0.0-universal.dmg U=')
    expect(() => run('pick_asset x64', 'version: 1.0.0\nfiles:\n  - url: ScholarCal-1.0.0-arm64.dmg\n    sha512: U=\n')).toThrow()
  })

  it('TC-DSK-SH-04: only companions newer than 1.0.1 are asked to quit; legacy ones get instructions', () => {
    expect(run('supports_quit_for_update 1.0.1 && echo yes || echo no', '')).toBe('no')
    expect(run('supports_quit_for_update "" && echo yes || echo no', '')).toBe('no')
    expect(run('supports_quit_for_update 1.2.0 && echo yes || echo no', '')).toBe('yes')
  })

  it('TC-DSK-SH-02: is POSIX sh with LF endings and only runs main when executed', () => {
    const text = readFileSync(script, 'utf8')
    expect(text.startsWith('#!/bin/sh\n')).toBe(true)
    expect(text).not.toContain('\r\n')
    expect(text).toContain('sha512_b64')
    // Copy beside the destination first, then swap with renames.
    expect(text).toMatch(/ditto "\$1" "\$2\.incoming"/)
    expect(execFileSync(shell!, ['-n', script]).toString()).toBe('')
  })
})
