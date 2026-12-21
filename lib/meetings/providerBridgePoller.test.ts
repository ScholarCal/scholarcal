import { describe, expect, it, vi } from 'vitest'
import { pollMeetingsProviderBridge } from './providerBridgePoller'

describe('provider bridge poller', () => {
  it('TC-MTG-POLLER-01: marks transcript ready when provider reports transcript.ready', async () => {
    const maybeSingle = vi.fn(async () => ({ data: { event: 'transcript.ready' }, error: null }))
    const externalEq = vi.fn(() => ({ maybeSingle }))
    const statusEq = vi.fn(() => ({ eq: externalEq }))
    const statusSelect = vi.fn(() => ({ eq: statusEq }))

    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqId = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqId }))

    const scanLimit = vi.fn(async () => ({
      data: [{ id: 'm1', user_id: 'u1', metadata: { external_session_id: 'ext-1' } }],
      error: null,
    }))
    const scanOrder = vi.fn(() => ({ limit: scanLimit }))
    const scanIn = vi.fn(() => ({ order: scanOrder }))
    const scanSelect = vi.fn(() => ({ in: scanIn }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') return { select: scanSelect, update }
      if (table === 'meeting_provider_bridge_status') return { select: statusSelect }
      return {}
    })

    const result = await pollMeetingsProviderBridge({ db: { from } as any, limit: 25 })

    expect(result).toEqual({ scanned: 1, updated: 1 })
    expect(update).toHaveBeenCalledWith({ transcript_status: 'ready' })
  })
})
