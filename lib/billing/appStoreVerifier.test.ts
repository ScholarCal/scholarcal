import { describe, expect, it, vi } from 'vitest'
import {
  AppStoreVerificationError,
  verifyAppStoreNotification,
  verifyAppStoreTransaction,
  type AppStoreSignedDataVerifier,
} from './appStoreVerifier'

function fakeVerifier(
  environment: 'production' | 'sandbox',
  behavior: 'accept' | 'reject',
): AppStoreSignedDataVerifier {
  return {
    environment,
    verifyTransaction: vi.fn(async () => {
      if (behavior === 'reject') throw new Error('bad signature')
      return { environment: environment === 'production' ? 'Production' : 'Sandbox' }
    }),
    verifyRenewalInfo: vi.fn(async () => ({})),
    verifyNotification: vi.fn(async () => {
      if (behavior === 'reject') throw new Error('bad signature')
      return { notificationUUID: 'event-id' }
    }),
  }
}

describe('App Store verifier environment selection', () => {
  it('accepts only the environment whose Apple verification succeeds', async () => {
    const production = fakeVerifier('production', 'reject')
    const sandbox = fakeVerifier('sandbox', 'accept')
    const result = await verifyAppStoreTransaction('signed-jws', [production, sandbox])
    expect(result.environment).toBe('sandbox')
    expect(production.verifyTransaction).toHaveBeenCalledOnce()
    expect(sandbox.verifyTransaction).toHaveBeenCalledOnce()
  })

  it('fails closed when every configured verifier rejects a notification', async () => {
    await expect(verifyAppStoreNotification('forged-jws', [
      fakeVerifier('production', 'reject'),
      fakeVerifier('sandbox', 'reject'),
    ])).rejects.toBeInstanceOf(AppStoreVerificationError)
  })
})
