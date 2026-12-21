import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const share = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios' },
  registerPlugin: () => ({ shareNextEvent: share }),
}))

import { clearSharedNextEvent, publishNextEvent } from './controlCenter'

describe('IOS-010 sign-out', () => {
  it('TC-IOS-CTL-15: signing out clears the shared next event even when it was just published', async () => {
    const now = Date.parse('2026-11-20T12:00:00Z')
    await publishNextEvent([{ id: 'e1', title: 'Private 1:1', start_time: '2026-11-20T15:00:00Z' }], now)
    expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'e1', title: '🤝 Private 1:1' }))
    await clearSharedNextEvent()
    expect(share).toHaveBeenLastCalledWith({})
    // The next account's identical-looking event is published again, not skipped.
    await publishNextEvent([{ id: 'e1', title: 'Private 1:1', start_time: '2026-11-20T15:00:00Z' }], now)
    expect(share).toHaveBeenCalledTimes(3)
  })

  it('TC-IOS-CTL-16: the app clears it whenever no one is signed in', () => {
    const app = readFileSync(join(__dirname, '../App.tsx'), 'utf8')
    expect(app).toMatch(/if \(!user\) \{\s*if \(!loading\) \{\s*clearCountdown\(\)[\s\S]*?void clearSharedNextEvent\(\)/)
  })
})
