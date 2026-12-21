/**
 * Versioned first-run privacy consent shared by the extension service worker
 * and its tests. Incrementing the version makes the disclosure appear again.
 */
export const PRIVACY_CONSENT_VERSION = 1;
export const PRIVACY_CONSENT_STORAGE_KEY = 'scholarcal_privacy_consent';
export const PRIVACY_POLICY_URL = 'https://scholarcal.com/privacy#browser-extension';

const PRE_CONSENT_MESSAGE_TYPES = new Set([
  'GET_CONSENT_STATUS',
  'GRANT_CONSENT',
  'REVOKE_CONSENT',
  'GET_APP_CONFIG',
  'GET_AUTH_STATUS',
  'SIGN_OUT',
]);

export function createPrivacyConsentRecord(now = new Date()) {
  const grantedAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  return Object.freeze({
    version: PRIVACY_CONSENT_VERSION,
    grantedAt,
  });
}

export function hasCurrentPrivacyConsent(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && value.version === PRIVACY_CONSENT_VERSION
    && typeof value.grantedAt === 'string'
    && !Number.isNaN(Date.parse(value.grantedAt)),
  );
}

export function canHandleWithoutPrivacyConsent(messageType) {
  return PRE_CONSENT_MESSAGE_TYPES.has(messageType);
}

export function isTrustedExtensionPage(sender, extensionId) {
  if (!sender || typeof extensionId !== 'string' || !extensionId) return false;
  try {
    const senderUrl = new URL(sender.url);
    return senderUrl.protocol === 'chrome-extension:' && senderUrl.hostname === extensionId;
  } catch {
    return false;
  }
}

export function privacyConsentRequiredResponse() {
  return {
    error: 'Review and accept the ScholarCal browser extension privacy disclosure to continue.',
    code: 'PRIVACY_CONSENT_REQUIRED',
    consentRequired: true,
    consentVersion: PRIVACY_CONSENT_VERSION,
    privacyPolicyUrl: PRIVACY_POLICY_URL,
  };
}
