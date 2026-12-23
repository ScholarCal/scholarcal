import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ readAiDataConsent: vi.fn() }))
const row = vi.hoisted(() => ({ result: { data: null as unknown, error: null as unknown } }))
vi.mock('@/lib/privacy/aiConsentStore', () => store)
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const chain: any = { from: () => chain, select: () => chain, eq: () => chain, maybeSingle: async () => row.result }
    return chain
  },
}))

import { aiPermissionGate, assertAiAllowed, isAiAllowed } from './aiConsent'
import { patchSettingsSchema, SETTINGS_DEFAULTS } from '@/lib/settings/schema'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('AI permission, server side (SEC-018)', () => {
  it('TC-SEC-018-01: a declined account is refused with a plain reason; granted and never-asked are not', async () => {
    store.readAiDataConsent.mockResolvedValue('declined')
    const refused = await aiPermissionGate('u1')
    expect(refused?.status).toBe(403)
    expect(await refused?.json()).toMatchObject({ code: 'AI_PERMISSION_REQUIRED', error: expect.stringContaining('Settings') })
    expect(await isAiAllowed('u1')).toBe(false)
    await expect(assertAiAllowed('u1')).rejects.toMatchObject({ code: 'AI_PERMISSION_REQUIRED' })

    for (const consent of ['granted', null]) {
      store.readAiDataConsent.mockResolvedValue(consent)
      expect(await aiPermissionGate('u1')).toBeNull()
      expect(await isAiAllowed('u1')).toBe(true)
    }
  })

  it('TC-SEC-018-02: when the choice cannot be read, nothing is sent', async () => {
    store.readAiDataConsent.mockRejectedValue(new Error('database down'))
    expect((await aiPermissionGate('u1'))?.status).toBe(503)
    expect(await isAiAllowed('u1')).toBe(false)
  })

  it('TC-SEC-018-03: a database without the column has never asked anyone; other errors throw', async () => {
    const { readAiDataConsent } = await vi.importActual<typeof import('./aiConsentStore')>('./aiConsentStore')
    row.result = { data: null, error: { code: '42703', message: 'column does not exist' } }
    expect(await readAiDataConsent('u1')).toBeNull()
    row.result = { data: null, error: { code: '57014', message: 'timeout' } }
    await expect(readAiDataConsent('u1')).rejects.toThrow('timeout')
    row.result = { data: { ai_data_consent: 'declined' }, error: null }
    expect(await readAiDataConsent('u1')).toBe('declined')
    row.result = { data: null, error: null }
    expect(await readAiDataConsent('u1')).toBeNull()
  })

  it('TC-SEC-018-04: settings accept only the two answers, and new rows do not name the column', () => {
    expect(patchSettingsSchema.safeParse({ ai_data_consent: 'granted', ai_data_consent_version: 1 }).success).toBe(true)
    expect(patchSettingsSchema.safeParse({ ai_data_consent: 'maybe' }).success).toBe(false)
    expect(Object.keys(SETTINGS_DEFAULTS).filter((key) => key.startsWith('ai_data'))).toEqual([])
  })
})
