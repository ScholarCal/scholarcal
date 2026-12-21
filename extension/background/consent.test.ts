import { describe, expect, it } from 'vitest'

import {
  PRIVACY_CONSENT_STORAGE_KEY,
  PRIVACY_CONSENT_VERSION,
  PRIVACY_POLICY_URL,
  canHandleWithoutPrivacyConsent,
  createPrivacyConsentRecord,
  hasCurrentPrivacyConsent,
  isTrustedExtensionPage,
  privacyConsentRequiredResponse,
} from './consent.js'

describe('extension privacy consent policy', () => {
  it('accepts only a valid record for the current disclosure version', () => {
    const record = createPrivacyConsentRecord(new Date('2026-07-15T05:00:00.000Z'))

    expect(PRIVACY_CONSENT_STORAGE_KEY).toBe('scholarcal_privacy_consent')
    expect(record).toEqual({
      version: PRIVACY_CONSENT_VERSION,
      grantedAt: '2026-07-15T05:00:00.000Z',
    })
    expect(hasCurrentPrivacyConsent(record)).toBe(true)
    expect(hasCurrentPrivacyConsent({ ...record, version: PRIVACY_CONSENT_VERSION - 1 })).toBe(false)
    expect(hasCurrentPrivacyConsent({ version: PRIVACY_CONSENT_VERSION, grantedAt: 'invalid' })).toBe(false)
    expect(hasCurrentPrivacyConsent(true)).toBe(false)
  })

  it('allows only disclosure, configuration, status, and cleanup messages before consent', () => {
    expect(canHandleWithoutPrivacyConsent('GET_CONSENT_STATUS')).toBe(true)
    expect(canHandleWithoutPrivacyConsent('GRANT_CONSENT')).toBe(true)
    expect(canHandleWithoutPrivacyConsent('GET_APP_CONFIG')).toBe(true)
    expect(canHandleWithoutPrivacyConsent('GET_AUTH_STATUS')).toBe(true)
    expect(canHandleWithoutPrivacyConsent('SIGN_OUT')).toBe(true)

    for (const type of [
      'GET_EVENTS',
      'API_FETCH',
      'GET_NOTES_WORKSPACE',
      'GET_STUDY_WORKSPACE',
      'OPEN_SIDE_PANEL',
      'OPEN_UPGRADE_PAGE',
      'UPLOAD_MEETING_AUDIO',
      'SCHEDULE_EVENT',
    ]) {
      expect(canHandleWithoutPrivacyConsent(type)).toBe(false)
    }
  })

  it('accepts an affirmative action only from this extension\'s own pages', () => {
    const extensionId = 'abcdefghijklmnopabcdefghijklmnop'
    expect(isTrustedExtensionPage(
      { url: `chrome-extension://${extensionId}/popup/popup.html` },
      extensionId,
    )).toBe(true)
    expect(isTrustedExtensionPage(
      { url: `chrome-extension://${extensionId}/sidepanel/index.html`, tab: { id: 12 } },
      extensionId,
    )).toBe(true)
    expect(isTrustedExtensionPage({ url: 'https://school.instructure.com/calendar' }, extensionId)).toBe(false)
    expect(isTrustedExtensionPage({ url: 'https://scholarcal.com/' }, extensionId)).toBe(false)
    expect(isTrustedExtensionPage({}, extensionId)).toBe(false)
  })

  it('returns a stable actionable denial without exposing workspace data', () => {
    expect(privacyConsentRequiredResponse()).toEqual({
      error: 'Review and accept the ScholarCal browser extension privacy disclosure to continue.',
      code: 'PRIVACY_CONSENT_REQUIRED',
      consentRequired: true,
      consentVersion: PRIVACY_CONSENT_VERSION,
      privacyPolicyUrl: PRIVACY_POLICY_URL,
    })
  })
})
