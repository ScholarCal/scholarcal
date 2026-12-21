import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { hasRealtimeCaptions, requestCaptionToken } from './captionAccess'

const response = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

describe('realtime caption access (MTG-012)', () => {
  it('TC-MTG-CAP-01: only paid internal tiers get realtime captions', () => {
    expect(hasRealtimeCaptions('free')).toBe(false)
    for (const tier of ['pro', 'max', 'team_pro', 'team_max', 'dev'] as const) expect(hasRealtimeCaptions(tier)).toBe(true)
  })

  it('TC-MTG-CAP-02: tells an upgrade-required answer apart from a temporary failure', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(response(200, { token: 't' }))
      .mockResolvedValueOnce(response(403, { code: 'UPGRADE_REQUIRED' }))
      .mockResolvedValueOnce(response(503, { code: 'LIVE_TRANSCRIPTION_NOT_CONFIGURED' }))
      .mockRejectedValueOnce(new Error('offline'))
    expect(await requestCaptionToken(fetchImpl)).toEqual({ kind: 'token', token: 't' })
    expect(await requestCaptionToken(fetchImpl)).toEqual({ kind: 'upgrade_required' })
    expect(await requestCaptionToken(fetchImpl)).toEqual({ kind: 'unavailable' })
    expect(await requestCaptionToken(fetchImpl)).toEqual({ kind: 'unavailable' })
  })

  it('TC-MTG-CAP-03: the recorder asks for a token before opening the PCM tap and stops for free plans', () => {
    const hook = readFileSync('src/components/meetings/useLiveCaptions.ts', 'utf8')
    const token = hook.indexOf('const first = await requestCaptionToken(fetch, signal)')
    const stop = hook.indexOf("if (first.kind === 'upgrade_required') { upgradeRequired.current = true; return }")
    const tap = hook.indexOf('await startPcmTap(')
    expect(token).toBeGreaterThan(0)
    expect(stop).toBeGreaterThan(token)
    expect(tap).toBeGreaterThan(stop)
    expect(hook).not.toContain("fetch('/api/meetings/transcribe-token'")
  })
})
