import { describe, expect, it, vi } from 'vitest'
import { classifyFeedFile, createReleaseFeed } from './releaseFeed'

const API = 'https://api.github.com/repos/ethanrxla/smartcalendar'

function github({ draft = false, tags = { 'v1.2.0': ['latest-mac.yml', 'ScholarCal-1.2.0-arm64.dmg', 'ScholarCal-1.2.0-arm64.zip'] } as Record<string, string[]> } = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const tag = /releases\/tags\/(.+)$/.exec(url)?.[1]
    if (tag) {
      const names = tags[decodeURIComponent(tag)]
      if (!names) return new Response('{}', { status: 404 })
      return Response.json({ tag_name: tag, draft, assets: names.map((name, i) => ({ name, url: `${API}/releases/assets/${i}` })) })
    }
    if (url.startsWith(`${API}/releases/assets/`)) {
      expect((init?.headers as Record<string, string>).Accept).toBe('application/octet-stream')
      return new Response(null, { status: 302, headers: { location: `https://objects.example/signed/${url.split('/').pop()}?sig=1` } })
    }
    if (url.startsWith('https://objects.example/signed/')) return new Response('version: 1.2.0\n', { status: 200 })
    return new Response('nope', { status: 500 })
  })
}

describe('desktop update feed (DSK-002)', () => {
  it('TC-DSK-FEED-01: only manifests and ScholarCal assets are served; versions are parsed from names', () => {
    expect(classifyFeedFile('latest-mac.yml')).toEqual({ kind: 'manifest', name: 'latest-mac.yml' })
    expect(classifyFeedFile('ScholarCal-1.2.0-arm64.dmg')).toMatchObject({ kind: 'asset', version: '1.2.0' })
    expect(classifyFeedFile('ScholarCal-1.2.0-arm64.zip.blockmap')).toMatchObject({ version: '1.2.0' })
    expect(classifyFeedFile('ScholarCal-Setup-1.2.0.exe')).toMatchObject({ version: '1.2.0' })
    expect(classifyFeedFile('ScholarCal-Setup-1.3.0-beta.1.exe')).toMatchObject({ version: '1.3.0-beta.1' })
    expect(classifyFeedFile('ScholarCal-1.2.0-beta-nightly.1-arm64.dmg')).toMatchObject({ version: '1.2.0-beta-nightly.1' })
    expect(classifyFeedFile('ScholarCal-Setup-1.2.0-beta-nightly.1.exe')).toMatchObject({ version: '1.2.0-beta-nightly.1' })
    expect(classifyFeedFile('ScholarCal-1.2.0-rc-1-x64.zip.blockmap')).toMatchObject({ version: '1.2.0-rc-1' })
    for (const bad of ['../secrets.yml', 'ScholarCal-1.2.0-arm64.dmg/../x', 'evil.dmg', 'latest-windows.yml', 'ScholarCal-arm64.dmg']) {
      expect(classifyFeedFile(bad), bad).toBeNull()
    }
  })

  it('TC-DSK-FEED-02: manifests come from the release named by latest, with the server token', async () => {
    const fetchImpl = github()
    const feed = createReleaseFeed({ fetchImpl, token: 'server-token', repo: 'ethanrxla/smartcalendar' })
    const res = await feed.serve('latest-mac.yml', '1.2.0')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('version: 1.2.0\n')
    expect(res.headers.get('content-type')).toContain('yaml')
    const [, init] = fetchImpl.mock.calls[0]
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer server-token')
    // The signed object URL is fetched without the GitHub token.
    const signed = fetchImpl.mock.calls.find(([url]) => String(url).startsWith('https://objects.example'))!
    expect(JSON.stringify(signed[1] ?? {})).not.toContain('server-token')
  })

  it('TC-DSK-FEED-03: binaries redirect (uncached) to the signed URL of their own version', async () => {
    const feed = createReleaseFeed({ fetchImpl: github(), token: 't' })
    const res = await feed.serve('ScholarCal-1.2.0-arm64.dmg', '1.9.0')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toMatch(/^https:\/\/objects\.example\/signed\//)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('TC-DSK-FEED-04: unknown files, missing releases and drafts are 404; GitHub outages are 503', async () => {
    const feed = createReleaseFeed({ fetchImpl: github(), token: 't' })
    expect((await feed.serve('ScholarCal-1.2.0-x64.dmg', '1.2.0')).status).toBe(404)
    expect((await feed.serve('latest-mac.yml', '9.9.9')).status).toBe(404)
    expect((await feed.serve('../etc/passwd', '1.2.0')).status).toBe(404)
    const drafts = createReleaseFeed({ fetchImpl: github({ draft: true }), token: 't' })
    expect((await drafts.serve('latest-mac.yml', '1.2.0')).status).toBe(404)
    const down = createReleaseFeed({ fetchImpl: vi.fn(async () => new Response('', { status: 502 })), token: 't' })
    expect((await down.serve('latest-mac.yml', '1.2.0')).status).toBe(503)
  })

  it('TC-DSK-FEED-07: transport errors after the release lookup are 503, not a thrown 500', async () => {
    const base = github()
    const asset = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/releases/assets/')) throw new TypeError('fetch failed')
      return base(url, init)
    })
    expect((await createReleaseFeed({ fetchImpl: asset, token: 't' }).serve('ScholarCal-1.2.0-arm64.dmg', '1.2.0')).status).toBe(503)
    const signed = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://objects.example')) throw new TypeError('socket hang up')
      return base(url, init)
    })
    expect((await createReleaseFeed({ fetchImpl: signed, token: 't' }).serve('latest-mac.yml', '1.2.0')).status).toBe(503)
    const body = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://objects.example')) return { ok: true, text: async () => { throw new Error('reset') } } as unknown as Response
      return base(url, init)
    })
    expect((await createReleaseFeed({ fetchImpl: body, token: 't' }).serve('latest-mac.yml', '1.2.0')).status).toBe(503)
  })

  it('TC-DSK-FEED-08: hyphenated prerelease assets are served from their own release', async () => {
    const feed = createReleaseFeed({ fetchImpl: github({ tags: { 'v1.2.0-beta-nightly.1': ['ScholarCal-1.2.0-beta-nightly.1-arm64.dmg'] } }), token: 't' })
    expect((await feed.serve('ScholarCal-1.2.0-beta-nightly.1-arm64.dmg', '1.1.0')).status).toBe(302)
  })

  it('TC-DSK-FEED-05: release lookups are cached for the TTL', async () => {
    let now = 0
    const fetchImpl = github()
    const feed = createReleaseFeed({ fetchImpl, token: 't', now: () => now, ttlMs: 1000 })
    await feed.release('1.2.0')
    await feed.release('1.2.0')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    now = 2000
    await feed.release('1.2.0')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
