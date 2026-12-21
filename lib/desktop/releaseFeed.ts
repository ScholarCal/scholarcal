/**
 * Update feed for the desktop shell (DSK-002).
 *
 * Release binaries and electron-builder's latest*.yml manifests live on GitHub
 * Releases of ethanrxla/smartcalendar. That repository is private, so shipped
 * apps, the scholarcal-desktop CLI, install.sh and the Homebrew cask cannot
 * read the assets directly without a GitHub token, and a token must never be
 * embedded in a client. This route is the public face of the feed:
 *
 *   GET /api/desktop/feed/latest-mac.yml   manifest of release v<latest>
 *   GET /api/desktop/feed/<asset>          302 to GitHub's short-lived signed URL
 *
 * The server holds a read-only token (DESKTOP_RELEASES_TOKEN). If the repo is
 * ever made public the token becomes optional. Manifests always come from the
 * release named by `latest` (lib/desktop/release.json), so the feed and
 * /api/desktop/version can never disagree; binaries are looked up by the
 * version in their file name, so versioned URLs (Homebrew, winget) stay valid.
 */

export const MANIFEST_FILES = new Set(['latest.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml'])
const ASSET_FILE = /^ScholarCal(?:-Setup)?-[0-9A-Za-z._-]+\.(?:dmg|zip|exe|AppImage|deb|blockmap)$/
const ASSET_VERSION = /-(\d+\.\d+\.\d+(?:-(?!(?:arm64|x64|universal|amd64|x86_64|aarch64)\b)[0-9A-Za-z.-]+?)?)(?=[-.](?:arm64|x64|universal|amd64|x86_64|aarch64|dmg|zip|exe|AppImage|deb)\b)/

export type FeedFile = { kind: 'manifest'; name: string } | { kind: 'asset'; name: string; version: string }

/** Classifies a requested file name; null for anything the feed must not serve. */
export function classifyFeedFile(name: string): FeedFile | null {
  if (typeof name !== 'string' || name.length > 200 || name.includes('/') || name.includes('\\') || name.includes('..')) return null
  if (MANIFEST_FILES.has(name)) return { kind: 'manifest', name }
  if (!ASSET_FILE.test(name)) return null
  const version = ASSET_VERSION.exec(name)?.[1]
  return version ? { kind: 'asset', name, version } : null
}

type Asset = { name: string; url: string }
type Release = { tag: string; draft: boolean; assets: Asset[] }
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export function createReleaseFeed({
  fetchImpl = fetch as FetchLike,
  token = process.env.DESKTOP_RELEASES_TOKEN,
  repo = process.env.DESKTOP_RELEASES_REPO || 'ethanrxla/smartcalendar',
  ttlMs = 5 * 60_000,
  now = () => Date.now(),
}: { fetchImpl?: FetchLike; token?: string; repo?: string; ttlMs?: number; now?: () => number } = {}) {
  const cache = new Map<string, { at: number; release: Release | null }>()
  const headers = (accept: string): Record<string, string> => ({
    Accept: accept,
    'User-Agent': 'scholarcal-desktop-feed',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  })

  async function release(version: string): Promise<Release | null> {
    const tag = `v${version}`
    const hit = cache.get(tag)
    if (hit && now() - hit.at < ttlMs) return hit.release
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
      headers: headers('application/vnd.github+json'), cache: 'no-store',
    })
    if (res.status === 404) {
      cache.set(tag, { at: now(), release: null })
      return null
    }
    if (!res.ok) throw new Error(`GitHub release lookup failed (${res.status})`)
    const body = await res.json() as { tag_name: string; draft?: boolean; assets?: { name: string; url: string }[] }
    const value: Release = {
      tag: body.tag_name, draft: Boolean(body.draft),
      assets: (body.assets ?? []).map(asset => ({ name: asset.name, url: asset.url })),
    }
    cache.set(tag, { at: now(), release: value })
    return value
  }

  /** Serves one feed file for the release line whose newest version is `latest`. */
  async function serve(name: string, latest: string): Promise<Response> {
    const file = classifyFeedFile(name)
    if (!file) return Response.json({ error: 'NOT_FOUND' }, { status: 404 })
    let found: Release | null
    try {
      found = await release(file.kind === 'manifest' ? latest : file.version)
    } catch {
      return Response.json({ error: 'FEED_UNAVAILABLE' }, { status: 503 })
    }
    // Drafts are still being built; never hand out a half-uploaded release.
    const asset = found && !found.draft ? found.assets.find(a => a.name === file.name) : undefined
    if (!asset) return Response.json({ error: 'NOT_FOUND' }, { status: 404 })

    // The asset API answers 302 to a signed object-storage URL that needs no token.
    try {
      const res = await fetchImpl(asset.url, { headers: headers('application/octet-stream'), redirect: 'manual', cache: 'no-store' })
      const location = res.headers.get('location')
      if (file.kind === 'manifest') {
        const body = location ? await fetchImpl(location, { cache: 'no-store' }) : res
        if (!body.ok) return Response.json({ error: 'FEED_UNAVAILABLE' }, { status: 503 })
        return new Response(await body.text(), {
          status: 200,
          headers: { 'Content-Type': 'text/yaml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
        })
      }
      if (!location) return Response.json({ error: 'FEED_UNAVAILABLE' }, { status: 503 })
      // Signed URLs expire within minutes, so the redirect must not be cached.
      return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } })
    } catch {
      // Transport errors and interrupted bodies get the same answer as an outage.
      return Response.json({ error: 'FEED_UNAVAILABLE' }, { status: 503 })
    }
  }

  return { serve, release }
}
