import { describe, expect, it, vi, beforeEach } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.restoreAllMocks()
  delete process.env.MEETILY_BASE_URL
  delete process.env.MEETILY_API_KEY
})

describe('meetings provider', () => {
  it('TC-MTG-PROVIDER-01: falls back to noop provider when meetily URL is not configured', async () => {
    const { getMeetingsProvider } = await import('./provider')
    const provider = getMeetingsProvider()

    const started = await provider.start({
      title: 'test',
      participants: [],
      source: 'manual',
      capture: { audio: true, screen: false, system_audio: true },
      context: { workspace: 'personal', tags: [] },
      consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
    })

    expect(started.external_session_id.startsWith('local-')).toBe(true)
  })

  it('TC-MTG-PROVIDER-02: uses Meetily HTTP provider when URL is configured', async () => {
    process.env.MEETILY_BASE_URL = 'https://meetily.local'
    const fetchMock = vi.spyOn(globalThis, 'fetch' as any).mockResolvedValue({
      ok: true,
      json: async () => ({ session_id: 'sess_123', started_at: '2026-03-02T00:00:00.000Z' }),
    } as any)

    const { getMeetingsProvider } = await import('./provider')
    const provider = getMeetingsProvider()

    const started = await provider.start({
      title: 'test',
      participants: [],
      source: 'manual',
      capture: { audio: true, screen: false, system_audio: true },
      context: { workspace: 'personal', tags: [] },
      consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
    })

    expect(fetchMock).toHaveBeenCalled()
    expect(started.external_session_id).toBe('sess_123')
  })
})
