import { describe, expect, it } from 'vitest'
import { compareVersions, downloadUrls, parseVersion, resolveShellRelease, shellStatus } from './shellVersion'
import releaseFile from './release.json'

describe('desktop shell versions (DSK-001)', () => {
  it('TC-DSK-VER-01: compares semver numerically, not as strings', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('v2.0.0', '1.99.99')).toBe(1)
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1)
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1)
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBe(-1)
    expect(() => compareVersions('1.0', '1.0.0')).toThrow()
    expect(parseVersion('1.0.0.0')).toBeNull()
  })

  it('TC-DSK-VER-02: below minimum is required, below latest is available', () => {
    const release = { latest: '1.4.0', minimum: '1.2.0' }
    expect(shellStatus('1.1.9', release)).toBe('update_required')
    expect(shellStatus('1.2.0', release)).toBe('update_available')
    expect(shellStatus('1.4.0', release)).toBe('current')
    expect(shellStatus('1.5.0-beta.1', release)).toBe('current')
    expect(shellStatus('garbage', release)).toBe('unknown')
    expect(shellStatus(null, release)).toBe('unknown')
  })

  it('TC-DSK-VER-03: env overrides the repo file; invalid values are ignored; minimum never exceeds latest', () => {
    const file = { latest: '1.3.0', minimum: '1.1.0', notes: 'n' }
    expect(resolveShellRelease({}, file)).toEqual({ latest: '1.3.0', minimum: '1.1.0', notes: 'n' })
    expect(resolveShellRelease({ DESKTOP_LATEST_VERSION: 'v1.4.0', DESKTOP_MINIMUM_VERSION: '1.2.0', DESKTOP_RELEASE_NOTES: 'x' }, file))
      .toEqual({ latest: '1.4.0', minimum: '1.2.0', notes: 'x' })
    expect(resolveShellRelease({ DESKTOP_LATEST_VERSION: 'latest!' }, file).latest).toBe('1.3.0')
    expect(resolveShellRelease({ DESKTOP_MINIMUM_VERSION: '9.0.0' }, file).minimum).toBe('1.3.0')
  })

  it('TC-DSK-VER-04: the committed release.json is valid', () => {
    expect(parseVersion(releaseFile.latest)).not.toBeNull()
    expect(parseVersion(releaseFile.minimum)).not.toBeNull()
    expect(compareVersions(releaseFile.minimum, releaseFile.latest)).toBeLessThanOrEqual(0)
  })

  it('TC-DSK-VER-05: download URLs go through the feed with per-arch mac images', () => {
    const urls = downloadUrls('https://scholarcal.com/', '1.2.0')
    expect(urls['mac-arm64']).toBe('https://scholarcal.com/api/desktop/feed/ScholarCal-1.2.0-arm64.dmg')
    expect(urls['mac-x64']).toBe('https://scholarcal.com/api/desktop/feed/ScholarCal-1.2.0-x64.dmg')
    expect(urls['win-x64']).toBe('https://scholarcal.com/api/desktop/feed/ScholarCal-Setup-1.2.0.exe')
  })
})
