export type AppStoreBillingEnvironment = 'production' | 'sandbox'
export type AppStorePlanKey = 'pro_monthly' | 'pro_annual' | 'max_monthly' | 'max_annual'
export type AppStoreBillingTier = 'pro' | 'max'

export type AppStoreProduct = {
  productId: string
  planKey: AppStorePlanKey
  tier: AppStoreBillingTier
}

export type AppStoreServerConfig = {
  bundleId: string
  appAppleId?: number
  environments: AppStoreBillingEnvironment[]
  sandboxReviewUserIds: ReadonlySet<string>
  rootCertificates: Buffer[]
  products: ReadonlyMap<string, AppStoreProduct>
}

export class AppStoreConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AppStoreConfigurationError'
  }
}

const PRODUCT_ENV_KEYS: ReadonlyArray<{
  envKey: string
  planKey: AppStorePlanKey
  tier: AppStoreBillingTier
}> = [
  { envKey: 'APPLE_IAP_PRO_MONTHLY', planKey: 'pro_monthly', tier: 'pro' },
  { envKey: 'APPLE_IAP_PRO_ANNUAL', planKey: 'pro_annual', tier: 'pro' },
  { envKey: 'APPLE_IAP_MAX_MONTHLY', planKey: 'max_monthly', tier: 'max' },
  { envKey: 'APPLE_IAP_MAX_ANNUAL', planKey: 'max_annual', tier: 'max' },
]

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim()
  if (!value) throw new AppStoreConfigurationError(`${key} is not configured`)
  return value
}

function parseEnvironment(raw: string | undefined): AppStoreBillingEnvironment {
  const value = (raw || 'production').trim().toLowerCase()
  if (value !== 'production' && value !== 'sandbox') {
    throw new AppStoreConfigurationError('APPLE_IAP_ENVIRONMENT must be production or sandbox')
  }
  return value
}

function parseRootCertificates(raw: string): Buffer[] {
  const encodedCertificates = raw
    .split(',')
    .map((value) => value.replace(/\s/g, ''))
    .filter(Boolean)

  if (!encodedCertificates.length) {
    throw new AppStoreConfigurationError('APPLE_IAP_ROOT_CA_BASE64 must contain at least one DER certificate')
  }

  return encodedCertificates.map((encoded, index) => {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new AppStoreConfigurationError(`APPLE_IAP_ROOT_CA_BASE64 certificate ${index + 1} is not valid base64`)
    }
    const certificate = Buffer.from(encoded, 'base64')
    if (certificate.length < 128) {
      throw new AppStoreConfigurationError(`APPLE_IAP_ROOT_CA_BASE64 certificate ${index + 1} is not a DER certificate`)
    }
    return certificate
  })
}

function parseProducts(env: NodeJS.ProcessEnv): ReadonlyMap<string, AppStoreProduct> {
  const products = new Map<string, AppStoreProduct>()
  for (const entry of PRODUCT_ENV_KEYS) {
    const productId = required(env, entry.envKey)
    if (products.has(productId)) {
      throw new AppStoreConfigurationError(`App Store product ID ${productId} is configured more than once`)
    }
    products.set(productId, {
      productId,
      planKey: entry.planKey,
      tier: entry.tier,
    })
  }
  return products
}

function parseSandboxReviewUserIds(raw: string | undefined): ReadonlySet<string> {
  const userIds = new Set<string>()
  for (const entry of raw?.split(',') ?? []) {
    const userId = entry.trim()
    if (!userId) continue
    if (!UUID_PATTERN.test(userId)) {
      throw new AppStoreConfigurationError(
        'APPLE_IAP_SANDBOX_REVIEW_USER_IDS must contain only comma-separated UUIDs',
      )
    }
    userIds.add(userId.toLowerCase())
  }
  return userIds
}

export function readAppStoreServerConfig(env: NodeJS.ProcessEnv = process.env): AppStoreServerConfig {
  const primaryEnvironment = parseEnvironment(env.APPLE_IAP_ENVIRONMENT)
  const allowSandbox = env.APPLE_IAP_ALLOW_SANDBOX?.trim().toLowerCase() === 'true'
  const sandboxReviewUserIds = parseSandboxReviewUserIds(env.APPLE_IAP_SANDBOX_REVIEW_USER_IDS)
  if (sandboxReviewUserIds.size > 0 && primaryEnvironment !== 'production') {
    throw new AppStoreConfigurationError(
      'APPLE_IAP_SANDBOX_REVIEW_USER_IDS is only supported on a production-primary backend',
    )
  }
  if (sandboxReviewUserIds.size > 0 && !allowSandbox) {
    throw new AppStoreConfigurationError(
      'APPLE_IAP_ALLOW_SANDBOX must be true when APPLE_IAP_SANDBOX_REVIEW_USER_IDS is configured',
    )
  }
  const environments: AppStoreBillingEnvironment[] = [primaryEnvironment]
  if (primaryEnvironment === 'production' && allowSandbox) {
    environments.push('sandbox')
  }

  let appAppleId: number | undefined
  if (environments.includes('production')) {
    const rawAppleId = required(env, 'APPLE_IAP_APPLE_ID')
    appAppleId = Number(rawAppleId)
    if (!Number.isSafeInteger(appAppleId) || appAppleId <= 0) {
      throw new AppStoreConfigurationError('APPLE_IAP_APPLE_ID must be a positive integer')
    }
  }

  return {
    bundleId: required(env, 'APPLE_IAP_BUNDLE_ID'),
    appAppleId,
    environments,
    sandboxReviewUserIds,
    rootCertificates: parseRootCertificates(required(env, 'APPLE_IAP_ROOT_CA_BASE64')),
    products: parseProducts(env),
  }
}
