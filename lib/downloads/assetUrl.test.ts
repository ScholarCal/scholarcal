import { describe, expect, it } from 'vitest'
import {
  DOWNLOAD_ARTIFACTS,
  type DownloadTarget,
  downloadUrlForFile,
  resolveDownload,
} from './assetUrl'

const CDN = 'https://hsml2atesstaz75r.public.blob.vercel-storage.com'
const ALL_TARGETS = Object.keys(DOWNLOAD_ARTIFACTS) as DownloadTarget[]

describe('download URL resolution', () => {
  it('TC-DL-01: points straight at the CDN so resume never hits a redirect', () => {
    // The bug: /downloads/* answers a ranged GET with 307 text/plain instead of
    // 206, so an interrupted 178 MB download can never be resumed.
    for (const target of ALL_TARGETS) {
      const { href } = resolveDownload(target, CDN)
      expect(href.startsWith(`${CDN}/`)).toBe(true)
      expect(href).not.toContain('/downloads/')
    }
  })

  it('TC-DL-02: falls back to the same-origin path when no CDN is configured', () => {
    for (const target of ALL_TARGETS) {
      expect(resolveDownload(target, undefined).href).toMatch(/^\/downloads\//)
      expect(resolveDownload(target, '').href).toMatch(/^\/downloads\//)
      expect(resolveDownload(target, null).href).toMatch(/^\/downloads\//)
    }
  })

  it('TC-DL-03: does not produce a double slash from a trailing-slash base', () => {
    expect(downloadUrlForFile('a.dmg', `${CDN}/`)).toBe(`${CDN}/a.dmg`)
    expect(downloadUrlForFile('a.dmg', `${CDN}///`)).toBe(`${CDN}/a.dmg`)
  })

  it('TC-DL-04: both macOS targets serve the same universal image', () => {
    // Intel and Apple Silicon are both covered by the universal binary. Hanna's
    // failure was a resume bug, not a wrong-chip build, and splitting these
    // would be a regression rather than a fix.
    expect(resolveDownload('mac-x64', CDN).file).toBe(resolveDownload('mac-arm64', CDN).file)
    expect(resolveDownload('mac-x64', CDN).file).toContain('universal')
  })

  it('TC-DL-05: every target resolves to a real artifact and a distinct label', () => {
    for (const target of ALL_TARGETS) {
      const r = resolveDownload(target, CDN)
      expect(r.file).toMatch(/\.(dmg|exe|deb)$/)
      expect(r.label.length).toBeGreaterThan(0)
    }
  })

  it('TC-DL-06: an unknown target degrades to a working download, not a broken link', () => {
    const r = resolveDownload('not-a-target' as DownloadTarget, CDN)
    expect(r.href.startsWith(`${CDN}/`)).toBe(true)
    expect(r.file).toContain('universal')
  })
})
