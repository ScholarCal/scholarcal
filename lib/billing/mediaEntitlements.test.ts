import { describe, expect, it, vi } from 'vitest'
import { consumeMediaUsage, evaluateMediaGate, type MediaGateResult } from './mediaEntitlements'

vi.mock('./serverEntitlements', () => ({ resolveFreshBillingTier: async () => 'free' }))

it.each(['youtube_single', 'youtube_playlist'] as const)('requires a paid Meetings plan for %s before accessing the usage ledger', async feature => {
  const result = await evaluateMediaGate({}, 'student', feature, 'meetings')
  expect(result).toMatchObject({ ok: false, decision: 'upgrade_required' })
})

it('honors the existing lifetime trial on the public API', async () => {
  const query = { select: () => query, eq: () => query, in: () => ({ count: 0 }) }
  const result = await evaluateMediaGate({ from: () => query }, 'student', 'youtube_single', 'public_api')
  expect(result).toMatchObject({ ok: true, decision: 'trial_allowed' })
})

function gate(decision: MediaGateResult['decision']): MediaGateResult {
  return {
    ok: true,
    decision,
    reasonCode: 'TEST',
    tier: decision === 'trial_allowed' ? 'free' : 'pro',
    queueTier: decision === 'trial_allowed' ? 'free' : 'pro',
    availableAfter: null,
    estimatedReadyAt: null,
  }
}

describe('consumeMediaUsage', () => {
  it('records a trial and job atomically through the authenticated usage RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null })

    await consumeMediaUsage(
      { rpc },
      'user-1',
      'youtube_single',
      gate('trial_allowed'),
      'youtube_summary_job',
      '11111111-1111-4111-8111-111111111111',
    )

    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc).toHaveBeenCalledWith('consume_user_feature_usage', {
      p_feature: 'youtube_single',
      p_event_types: ['trial_consumed', 'job_created'],
      p_ref_type: 'youtube_summary_job',
      p_ref_id: '11111111-1111-4111-8111-111111111111',
    })
  })

  it('records normal usage once and surfaces ledger failures', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { message: 'permission denied' } })

    await expect(consumeMediaUsage(
      { rpc },
      'user-1',
      'youtube_single',
      gate('allowed'),
      'youtube_summary_job',
      '22222222-2222-4222-8222-222222222222',
    )).rejects.toThrow('USAGE_INSERT_FAILED:permission denied')

    expect(rpc).toHaveBeenCalledWith('consume_user_feature_usage', {
      p_feature: 'youtube_single',
      p_event_types: ['job_created'],
      p_ref_type: 'youtube_summary_job',
      p_ref_id: '22222222-2222-4222-8222-222222222222',
    })
  })
})
