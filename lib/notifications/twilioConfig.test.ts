import { describe, expect, it } from 'vitest'
import {
  isTwilioAuthorizationFailure,
  resolveTwilioCredentialChain,
  resolveTwilioSendCredentials,
  twilioConfigSummary,
  twilioConfigWarnings,
  validateTwilioConfig,
} from './twilioConfig'

// Built at runtime so secret scanners don't mistake test fixtures for real credentials.
const fakeHex = (n: number) => '0123456789abcdef'.repeat(4).slice(0, n)
const ACCOUNT_SID = 'AC' + fakeHex(32)
const AUTH_TOKEN = '0123456789abcdef0123456789abcdef'
const API_KEY_SID = 'SK' + fakeHex(32)
const API_KEY_SECRET = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bD1fH'
const MESSAGING_SERVICE_SID = 'MG' + fakeHex(32)

const WITH_AUTH_TOKEN = {
  accountSid: ACCOUNT_SID,
  authToken: AUTH_TOKEN,
  messagingServiceSid: MESSAGING_SERVICE_SID,
}

const WITH_API_KEY = {
  accountSid: ACCOUNT_SID,
  apiKeySid: API_KEY_SID,
  apiKeySecret: API_KEY_SECRET,
  messagingServiceSid: MESSAGING_SERVICE_SID,
}

describe('resolveTwilioSendCredentials', () => {
  it('TC-TC-01: uses the API Key when both credential kinds are present', () => {
    // Scoped and revocable without rotating the token every webhook depends on.
    expect(resolveTwilioSendCredentials({ ...WITH_AUTH_TOKEN, ...WITH_API_KEY })).toEqual({
      username: API_KEY_SID, password: API_KEY_SECRET, kind: 'api_key',
    })
  })

  it('TC-TC-02: falls back to the account SID and Auth Token', () => {
    expect(resolveTwilioSendCredentials(WITH_AUTH_TOKEN)).toEqual({
      username: ACCOUNT_SID, password: AUTH_TOKEN, kind: 'auth_token',
    })
  })

  it('TC-TC-03: returns null when neither pair is complete', () => {
    expect(resolveTwilioSendCredentials({ accountSid: ACCOUNT_SID, apiKeySid: API_KEY_SID })).toBeNull()
    expect(resolveTwilioSendCredentials({ accountSid: ACCOUNT_SID })).toBeNull()
  })

  it('TC-TC-04: ignores a malformed API Key rather than sending a doomed request', () => {
    expect(resolveTwilioSendCredentials({
      ...WITH_AUTH_TOKEN, apiKeySid: API_KEY_SID, apiKeySecret: 'too-short',
    })?.kind).toBe('auth_token')
  })
})

describe('validateTwilioConfig capabilities', () => {
  it('TC-TC-05: an Auth Token configuration can send and verify webhooks', () => {
    const result = validateTwilioConfig(WITH_AUTH_TOKEN)
    expect(result.valid).toBe(true)
    expect(result.capabilities).toEqual({ send: true, webhookVerification: true })
  })

  it('TC-TC-06: an API-Key-only configuration can send but not verify webhooks', () => {
    // The live state: reminders go out, STOP replies cannot be trusted.
    const result = validateTwilioConfig(WITH_API_KEY)
    expect(result.valid).toBe(true)
    expect(result.capabilities).toEqual({ send: true, webhookVerification: false })
  })

  it('TC-TC-07: a missing Auth Token warns rather than blocking deliverable reminders', () => {
    const result = validateTwilioConfig(WITH_API_KEY)
    expect(twilioConfigSummary(result)).toBeNull()
    expect(twilioConfigWarnings(result)[0]).toContain('STOP')
  })

  it('TC-TC-08: a malformed Auth Token alongside a good API Key is a warning, not an error', () => {
    const result = validateTwilioConfig({ ...WITH_API_KEY, authToken: 'x'.repeat(101) })
    expect(result.valid).toBe(true)
    expect(result.capabilities.send).toBe(true)
    expect(result.capabilities.webhookVerification).toBe(false)
    expect(twilioConfigWarnings(result)[0]).toContain('got 101')
  })

  it('TC-TC-09: no usable credentials at all is a blocking error', () => {
    const result = validateTwilioConfig({
      accountSid: ACCOUNT_SID, authToken: 'x'.repeat(101), messagingServiceSid: MESSAGING_SERVICE_SID,
    })
    expect(result.valid).toBe(false)
    expect(result.capabilities.send).toBe(false)
    expect(twilioConfigSummary(result)).toContain('No usable Twilio credentials')
  })
})

describe('validateTwilioConfig shape checks', () => {
  it('TC-TC-10: never echoes the offending secret back', () => {
    const secret = 'super-secret-value-that-should-not-leak'
    const result = validateTwilioConfig({ ...WITH_AUTH_TOKEN, authToken: secret })
    const text = [twilioConfigSummary(result), ...twilioConfigWarnings(result)].join(' ')
    expect(text).not.toContain(secret)
  })

  it('TC-TC-11: rejects an account SID without the AC prefix', () => {
    const result = validateTwilioConfig({ ...WITH_AUTH_TOKEN, accountSid: AUTH_TOKEN })
    expect(result.problems.some((problem) => problem.field === 'accountSid')).toBe(true)
    expect(result.valid).toBe(false)
  })

  it('TC-TC-12: rejects a half-supplied API Key', () => {
    const result = validateTwilioConfig({ ...WITH_AUTH_TOKEN, apiKeySid: API_KEY_SID })
    expect(result.problems.some((problem) => problem.field === 'apiKey')).toBe(true)
    expect(result.valid).toBe(false)
  })

  it('TC-TC-13: requires a sender', () => {
    const result = validateTwilioConfig({ ...WITH_AUTH_TOKEN, messagingServiceSid: null })
    expect(result.problems.some((problem) => problem.field === 'sender')).toBe(true)
  })

  it('TC-TC-14: accepts a bare E.164 from-number when no service is set', () => {
    expect(validateTwilioConfig({
      ...WITH_AUTH_TOKEN, messagingServiceSid: null, fromNumber: '+16507194643',
    }).valid).toBe(true)
  })

  it('TC-TC-15: rejects a messaging service SID with the wrong prefix', () => {
    const result = validateTwilioConfig({
      ...WITH_AUTH_TOKEN, messagingServiceSid: 'PN0123456789abcdef0123456789abcdef',
    })
    expect(result.problems.some((problem) => problem.field === 'sender')).toBe(true)
  })
})

describe('resolveTwilioCredentialChain', () => {
  it('TC-TC-16: returns both credentials, API Key first', () => {
    const chain = resolveTwilioCredentialChain({ ...WITH_AUTH_TOKEN, ...WITH_API_KEY })
    expect(chain.map((entry) => entry.kind)).toEqual(['api_key', 'auth_token'])
  })

  it('TC-TC-17: a Restricted API Key cannot take the channel down on its own', () => {
    // A restricted key without messaging permission authenticates and then
    // refuses to send; the Auth Token has to remain reachable behind it.
    const chain = resolveTwilioCredentialChain({ ...WITH_AUTH_TOKEN, ...WITH_API_KEY })
    expect(chain).toHaveLength(2)
    expect(chain[1]).toEqual({ username: ACCOUNT_SID, password: AUTH_TOKEN, kind: 'auth_token' })
  })

  it('TC-TC-18: omits credentials that are not well-formed', () => {
    expect(resolveTwilioCredentialChain({ ...WITH_API_KEY, apiKeySecret: 'short' }).map((e) => e.kind))
      .toEqual([])
  })
})

describe('isTwilioAuthorizationFailure', () => {
  it('TC-TC-19: treats 401 and 403 as credential-scoped', () => {
    expect(isTwilioAuthorizationFailure(401, 20003)).toBe(true)
    expect(isTwilioAuthorizationFailure(403, null)).toBe(true)
  })

  it('TC-TC-19b: covers a Restricted API Key missing a permission (70051)', () => {
    // Observed live: 401 + 70051. An allowlist of authentication codes missed
    // it and made a recoverable failure fatal.
    expect(isTwilioAuthorizationFailure(401, 70051)).toBe(true)
  })

  it('TC-TC-20: does not retry a geo-permission rejection', () => {
    // 21408 fails identically for every credential — retrying only doubles
    // the latency of a certain failure.
    expect(isTwilioAuthorizationFailure(400, 21408)).toBe(false)
  })

  it('TC-TC-21: does not retry server errors or rate limits', () => {
    expect(isTwilioAuthorizationFailure(500, null)).toBe(false)
    expect(isTwilioAuthorizationFailure(429, null)).toBe(false)
  })
})
