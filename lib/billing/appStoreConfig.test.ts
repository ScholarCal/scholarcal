import { describe, expect, it } from 'vitest'
import {
  AppStoreConfigurationError,
  readAppStoreServerConfig,
} from './appStoreConfig'

function configuredEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    APPLE_IAP_ENVIRONMENT: 'production',
    APPLE_IAP_ALLOW_SANDBOX: 'true',
    APPLE_IAP_BUNDLE_ID: 'com.scholarcal.app',
    APPLE_IAP_APPLE_ID: '1234567890',
    APPLE_IAP_ROOT_CA_BASE64: Buffer.alloc(256, 7).toString('base64'),
    APPLE_IAP_PRO_MONTHLY: 'com.scholarcal.pro.monthly',
    APPLE_IAP_PRO_ANNUAL: 'com.scholarcal.pro.annual',
    APPLE_IAP_MAX_MONTHLY: 'com.scholarcal.max.monthly',
    APPLE_IAP_MAX_ANNUAL: 'com.scholarcal.max.annual',
    ...overrides,
  }
}

describe('readAppStoreServerConfig', () => {
  it('builds a strict product map and allows explicitly configured sandbox verification', () => {
    const config = readAppStoreServerConfig(configuredEnv())
    expect(config.environments).toEqual(['production', 'sandbox'])
    expect(config.appAppleId).toBe(1234567890)
    expect(config.sandboxReviewUserIds.size).toBe(0)
    expect(config.products.get('com.scholarcal.max.annual')).toEqual({
      productId: 'com.scholarcal.max.annual',
      planKey: 'max_annual',
      tier: 'max',
    })
  })

  it('normalizes an exact UUID allowlist for the App Review sandbox exception', () => {
    const config = readAppStoreServerConfig(configuredEnv({
      APPLE_IAP_SANDBOX_REVIEW_USER_IDS: ' 2F1DF4A2-1669-4E34-92C2-587DF648EF18,32f3fab8-6d93-4480-96dc-fd00f0b2b278 ',
    }))
    expect([...config.sandboxReviewUserIds]).toEqual([
      '2f1df4a2-1669-4e34-92c2-587df648ef18',
      '32f3fab8-6d93-4480-96dc-fd00f0b2b278',
    ])
  })

  it('fails closed for a malformed or unverifiable sandbox review allowlist', () => {
    expect(() => readAppStoreServerConfig(configuredEnv({
      APPLE_IAP_SANDBOX_REVIEW_USER_IDS: 'reviewer@example.com',
    }))).toThrow(/only comma-separated UUIDs/)
    expect(() => readAppStoreServerConfig(configuredEnv({
      APPLE_IAP_ALLOW_SANDBOX: 'false',
      APPLE_IAP_SANDBOX_REVIEW_USER_IDS: '2f1df4a2-1669-4e34-92c2-587df648ef18',
    }))).toThrow(/APPLE_IAP_ALLOW_SANDBOX must be true/)
  })

  it('does not require the numeric App Apple ID for a sandbox-only backend', () => {
    const env = configuredEnv({ APPLE_IAP_ENVIRONMENT: 'sandbox', APPLE_IAP_APPLE_ID: '' })
    const config = readAppStoreServerConfig(env)
    expect(config.environments).toEqual(['sandbox'])
    expect(config.appAppleId).toBeUndefined()
  })

  it('fails closed when production identity is incomplete', () => {
    expect(() => readAppStoreServerConfig(configuredEnv({ APPLE_IAP_APPLE_ID: '' })))
      .toThrow(AppStoreConfigurationError)
  })

  it('rejects duplicate product IDs instead of ambiguously granting a tier', () => {
    expect(() => readAppStoreServerConfig(configuredEnv({
      APPLE_IAP_MAX_ANNUAL: 'com.scholarcal.pro.monthly',
    }))).toThrow(/configured more than once/)
  })

  it('rejects malformed certificate input before constructing a verifier', () => {
    expect(() => readAppStoreServerConfig(configuredEnv({ APPLE_IAP_ROOT_CA_BASE64: 'not base64!' })))
      .toThrow(/not valid base64/)
  })
})
