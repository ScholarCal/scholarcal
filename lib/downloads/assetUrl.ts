/**
 * Resolves desktop download URLs.
 *
 * These artifacts are large (the macOS universal image is ~178 MB), so an
 * interrupted download is normal rather than exceptional and resume has to work.
 *
 * `/downloads/*` 307-redirects to object storage (next.config.js). That is fine
 * for the first request, but when a browser resumes it re-issues a ranged GET
 * against the URL it recorded. The redirect answers `307 text/plain` instead of
 * `206 Partial Content`, so the browser rejects its own partial file:
 *
 *     Safari can't resume this download.
 *     The file "ScholarCal-1.0.0-universal.dmg.download" doesn't appear to be a
 *     valid download file.
 *
 * Pointing the link straight at the CDN removes the redirect from the resume
 * path, and object storage answers ranged requests with a real 206. The
 * `/downloads/*` path stays as the fallback for local development and for any
 * deployment with no CDN configured.
 */

export type DownloadTarget =
  | 'mac-arm64'
  | 'mac-x64'
  | 'windows-x64'
  | 'windows-arm64'
  | 'linux-x64'
  | 'linux-arm64'

export type DownloadArtifact = {
  readonly label: string
  readonly file: string
}

/**
 * Catalog rather than a switch: a new platform is an entry here, and nothing
 * that already works has to be edited to admit it (MASTER_SPEC ENG-003).
 *
 * Both macOS targets intentionally resolve to the same universal image. It
 * carries arm64 and x86_64 slices, so Intel and Apple Silicon are already both
 * served correctly and a per-chip build would be a regression, not a fix.
 */
export const DOWNLOAD_ARTIFACTS: Readonly<Record<DownloadTarget, DownloadArtifact>> = {
  'mac-arm64': { label: 'Download for macOS (Apple Silicon)', file: 'ScholarCal-1.0.0-universal.dmg' },
  'mac-x64': { label: 'Download for macOS (Intel)', file: 'ScholarCal-1.0.0-universal.dmg' },
  'windows-x64': { label: 'Download for Windows (x64)', file: 'ScholarCal-Setup-1.0.0-x64.exe' },
  'windows-arm64': { label: 'Download for Windows (ARM64)', file: 'ScholarCal-Setup-1.0.0-arm64.exe' },
  'linux-x64': { label: 'Download for Linux (.deb)', file: 'ScholarCal-1.0.0-amd64.deb' },
  'linux-arm64': { label: 'Download for Linux (ARM .deb)', file: 'ScholarCal-1.0.0-arm64.deb' },
}

/** Trailing slashes here would produce `//file` against the CDN. */
function normalizeBase(base: string | undefined | null): string {
  return String(base ?? '').trim().replace(/\/+$/, '')
}

/**
 * Direct CDN URL when one is configured, same-origin path otherwise.
 * Never returns a URL that redirects, which is the whole point.
 */
export function downloadUrlForFile(file: string, cdnBase?: string | null): string {
  const base = normalizeBase(cdnBase)
  return base ? `${base}/${file}` : `/downloads/${file}`
}

export function resolveDownload(
  target: DownloadTarget,
  cdnBase?: string | null,
): { label: string; href: string; file: string } {
  const artifact = DOWNLOAD_ARTIFACTS[target] ?? DOWNLOAD_ARTIFACTS['mac-arm64']
  return {
    label: artifact.label,
    file: artifact.file,
    href: downloadUrlForFile(artifact.file, cdnBase),
  }
}

/** Public CDN base, safe to inline into a client bundle (the bucket is public). */
export function publicDownloadsCdnBase(): string {
  return normalizeBase(process.env.NEXT_PUBLIC_DOWNLOADS_CDN_URL)
}
