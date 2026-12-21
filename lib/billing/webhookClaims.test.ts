import { describe, expect, it } from 'vitest'

import { existingWebhookClaimState } from './webhookClaims'

describe('existingWebhookClaimState', () => {
  const now = Date.parse('2026-07-15T12:00:00.000Z')

  it('distinguishes completed events from work still in flight', () => {
    expect(existingWebhookClaimState({ status: 'processed', updated_at: '2026-07-15T11:59:00.000Z' }, now)).toBe('processed')
    expect(existingWebhookClaimState({ status: 'processing', updated_at: '2026-07-15T11:59:00.000Z' }, now)).toBe('busy')
  })

  it('reclaims failed, stale, or malformed processing rows', () => {
    expect(existingWebhookClaimState({ status: 'failed', updated_at: '2026-07-15T11:59:00.000Z' }, now)).toBe('retry')
    expect(existingWebhookClaimState({ status: 'processing', updated_at: '2026-07-15T11:54:00.000Z' }, now)).toBe('retry')
    expect(existingWebhookClaimState({ status: 'processing', updated_at: 'invalid' }, now)).toBe('retry')
  })
})
