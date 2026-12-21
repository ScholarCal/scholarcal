import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'
import releaseFile from '@/lib/desktop/release.json'

afterEach(() => vi.unstubAllEnvs())

describe('GET /api/desktop/version (DSK-001)', () => {
  it('TC-DSK-API-01: public, no auth, returns latest/minimum/download URLs and says UI is synced', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://scholarcal.com')
    const res = await GET(new Request('https://scholarcal.com/api/desktop/version'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.latest).toBe(releaseFile.latest)
    expect(body.minimum).toBe(releaseFile.minimum)
    expect(body.ui).toBe('synced')
    expect(body.download_urls['mac-arm64']).toBe(`https://scholarcal.com/api/desktop/feed/ScholarCal-${releaseFile.latest}-arm64.dmg`)
    expect(body.release_page).toBe('https://scholarcal.com/download')
    expect(body.status).toBeUndefined()
    expect(res.headers.get('cache-control')).toContain('max-age')
  })

  it('TC-DSK-API-02: ?current= reports where a shell stands, using env overrides', async () => {
    vi.stubEnv('DESKTOP_LATEST_VERSION', '1.5.0')
    vi.stubEnv('DESKTOP_MINIMUM_VERSION', '1.2.0')
    const status = async (current: string) =>
      (await (await GET(new Request(`https://scholarcal.com/api/desktop/version?current=${current}`))).json()).status
    expect(await status('1.1.0')).toBe('update_required')
    expect(await status('1.4.9')).toBe('update_available')
    expect(await status('1.5.0')).toBe('current')
    expect(await status('nonsense')).toBe('unknown')
  })
})
