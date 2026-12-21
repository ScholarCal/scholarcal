import { describe, expect, it } from 'vitest'
import { derivePushSettingState } from './pushSettingState'
import { loadSettingsAndIntegrations, nextNotifyPush } from './settingsLoad'

type Responses = Record<string, unknown | Error>
const fetcher = (responses: Responses) => async <T,>(path: string): Promise<T> => {
  const value = responses[path]
  if (value instanceof Error) throw value
  return value as T
}

describe('loadSettingsAndIntegrations (Settings push row)', () => {
  it('reads timezone, notify_push and connections when both requests succeed', async () => {
    const result = await loadSettingsAndIntegrations(fetcher({
      '/api/settings': { settings: { timezone: 'Europe/London', notify_push: true } },
      '/api/integrations/status': { connections: [{ provider: 'google' }] },
    }))
    expect(result).toEqual({ timezone: 'Europe/London', notifyPush: true, connections: [{ provider: 'google' }], error: null })
  })

  it('TC-NTF010-18: regression — a failed integrations request still loads notify_push, so Enable is not stuck disabled', async () => {
    const result = await loadSettingsAndIntegrations(fetcher({
      '/api/settings': { settings: { notify_push: false } },
      '/api/integrations/status': new Error('Integration status failed'),
    }))
    expect(result.notifyPush).toBe(false)
    expect(result.connections).toBeNull()
    expect(result.error).toBe('Integration status failed')
    expect(derivePushSettingState({ permission: 'granted', notifyPush: result.notifyPush })).toBe('off')
  })

  it('TC-NTF010-19: a failed settings request keeps the last known notify_push (off if unknown) and reports the error', async () => {
    const result = await loadSettingsAndIntegrations(fetcher({
      '/api/settings': new Error('Settings failed'),
      '/api/integrations/status': { connections: [] },
    }))
    expect(result).toEqual({ timezone: null, notifyPush: null, connections: [], error: 'Settings failed' })
    // Nothing known yet: Enable stays available instead of a disabled "checking".
    expect(derivePushSettingState({ permission: 'granted', notifyPush: nextNotifyPush(null, result.notifyPush) })).toBe('off')
    // Already known to be on (e.g. right after a successful enable): stays On.
    expect(derivePushSettingState({ permission: 'granted', notifyPush: nextNotifyPush(true, result.notifyPush) })).toBe('on')
  })

  it('nextNotifyPush: a fresh value always wins', () => {
    expect(nextNotifyPush(true, false)).toBe(false)
    expect(nextNotifyPush(false, true)).toBe(true)
    expect(nextNotifyPush(null, null)).toBe(false)
  })
})
