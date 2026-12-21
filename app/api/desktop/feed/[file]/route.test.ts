import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

describe('GET /api/desktop/feed/[file] (DSK-002)', () => {
  it('TC-DSK-FEED-06: serves the manifest of the release named by DESKTOP_LATEST_VERSION', async () => {
    vi.stubEnv('DESKTOP_LATEST_VERSION', '1.7.0')
    vi.stubEnv('DESKTOP_RELEASES_TOKEN', 'tok')
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/releases/tags/v1.7.0')) return Response.json({ tag_name: 'v1.7.0', assets: [{ name: 'latest.yml', url: 'https://api.github.com/a/1' }] })
      if (url === 'https://api.github.com/a/1') return new Response('version: 1.7.0', { status: 200 })
      return new Response('', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { GET } = await import('./route')
    const res = await GET(new Request('https://scholarcal.com/api/desktop/feed/latest.yml'), { params: Promise.resolve({ file: 'latest.yml' }) })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('version: 1.7.0')
    const bad = await GET(new Request('https://scholarcal.com/api/desktop/feed/x'), { params: Promise.resolve({ file: 'package.json' }) })
    expect(bad.status).toBe(404)
  })
})
