import {
  Environment,
  SignedDataVerifier,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library'
import {
  readAppStoreServerConfig,
  type AppStoreBillingEnvironment,
  type AppStoreServerConfig,
} from './appStoreConfig'

export interface AppStoreSignedDataVerifier {
  environment: AppStoreBillingEnvironment
  verifyTransaction(signedTransaction: string): Promise<JWSTransactionDecodedPayload>
  verifyRenewalInfo(signedRenewalInfo: string): Promise<JWSRenewalInfoDecodedPayload>
  verifyNotification(signedPayload: string): Promise<ResponseBodyV2DecodedPayload>
}

export type VerifiedWithEnvironment<T> = {
  environment: AppStoreBillingEnvironment
  payload: T
  verifier: AppStoreSignedDataVerifier
}

export class AppStoreVerificationError extends Error {
  constructor(message = 'Apple signed data could not be verified') {
    super(message)
    this.name = 'AppStoreVerificationError'
  }
}

class OfficialAppStoreVerifier implements AppStoreSignedDataVerifier {
  private readonly verifier: SignedDataVerifier

  constructor(
    public readonly environment: AppStoreBillingEnvironment,
    config: AppStoreServerConfig,
  ) {
    const appleEnvironment = environment === 'production' ? Environment.PRODUCTION : Environment.SANDBOX
    this.verifier = new SignedDataVerifier(
      config.rootCertificates,
      true,
      appleEnvironment,
      config.bundleId,
      environment === 'production' ? config.appAppleId : undefined,
    )
  }

  verifyTransaction(signedTransaction: string) {
    return this.verifier.verifyAndDecodeTransaction(signedTransaction)
  }

  verifyRenewalInfo(signedRenewalInfo: string) {
    return this.verifier.verifyAndDecodeRenewalInfo(signedRenewalInfo)
  }

  verifyNotification(signedPayload: string) {
    return this.verifier.verifyAndDecodeNotification(signedPayload)
  }
}

export function createAppStoreVerifiers(config: AppStoreServerConfig): AppStoreSignedDataVerifier[] {
  return config.environments.map((environment) => new OfficialAppStoreVerifier(environment, config))
}

export function getConfiguredAppStoreVerification() {
  const config = readAppStoreServerConfig()
  return { config, verifiers: createAppStoreVerifiers(config) }
}

async function verifyWithAny<T>(
  verifiers: AppStoreSignedDataVerifier[],
  verify: (verifier: AppStoreSignedDataVerifier) => Promise<T>,
): Promise<VerifiedWithEnvironment<T>> {
  for (const verifier of verifiers) {
    try {
      return {
        environment: verifier.environment,
        payload: await verify(verifier),
        verifier,
      }
    } catch {
      // A payload is tried against every explicitly configured Apple
      // environment. It is accepted only if Apple's signature checks pass.
    }
  }
  throw new AppStoreVerificationError()
}

export function verifyAppStoreTransaction(
  signedTransaction: string,
  verifiers: AppStoreSignedDataVerifier[],
) {
  return verifyWithAny(verifiers, (verifier) => verifier.verifyTransaction(signedTransaction))
}

export function verifyAppStoreNotification(
  signedPayload: string,
  verifiers: AppStoreSignedDataVerifier[],
) {
  return verifyWithAny(verifiers, (verifier) => verifier.verifyNotification(signedPayload))
}
