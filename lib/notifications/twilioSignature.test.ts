import { describe, expect, it } from 'vitest'
import {
  buildTwilioSignatureBase,
  computeTwilioSignature,
  parseTwilioFormBody,
  verifyTwilioSignature,
} from './twilioSignature'

const TOKEN = '12345678901234567890123456789012'
const URL = 'https://scholarcal.com/api/webhooks/twilio/sms'

const PARAMS = {
  From: '+16507194643',
  To: '+16507194643',
  Body: 'STOP',
  MessageSid: 'SM1234567890abcdef',
}

describe('signature base string', () => {
  it('TC-TS-01: appends parameters sorted by key with no separators', () => {
    expect(buildTwilioSignatureBase('https://x.test/hook', { b: '2', a: '1' }))
      .toBe('https://x.test/hooka1b2')
  })

  it('TC-TS-02: includes the full URL, query string and all', () => {
    const base = buildTwilioSignatureBase('https://x.test/hook?z=9', { a: '1' })
    expect(base.startsWith('https://x.test/hook?z=9')).toBe(true)
  })
})

describe('verifyTwilioSignature', () => {
  const valid = computeTwilioSignature(TOKEN, URL, PARAMS)

  it('TC-TS-03: accepts a correctly signed request', () => {
    expect(verifyTwilioSignature({
      authToken: TOKEN, signature: valid, url: URL, params: PARAMS,
    })).toBe(true)
  })

  it('TC-TS-04: rejects a forged STOP for someone else\'s number', () => {
    // The whole point: knowing the URL must not be enough to opt a user out.
    expect(verifyTwilioSignature({
      authToken: TOKEN,
      signature: valid,
      url: URL,
      params: { ...PARAMS, From: '+15551234567' },
    })).toBe(false)
  })

  it('TC-TS-05: rejects a tampered body', () => {
    expect(verifyTwilioSignature({
      authToken: TOKEN, signature: valid, url: URL, params: { ...PARAMS, Body: 'START' },
    })).toBe(false)
  })

  it('TC-TS-06: rejects when the URL does not match what was signed', () => {
    expect(verifyTwilioSignature({
      authToken: TOKEN, signature: valid, url: `${URL}?extra=1`, params: PARAMS,
    })).toBe(false)
  })

  it('TC-TS-07: rejects a missing or malformed signature without throwing', () => {
    expect(verifyTwilioSignature({ authToken: TOKEN, signature: null, url: URL, params: PARAMS })).toBe(false)
    expect(verifyTwilioSignature({ authToken: TOKEN, signature: '', url: URL, params: PARAMS })).toBe(false)
    expect(verifyTwilioSignature({ authToken: TOKEN, signature: 'not-base64!!', url: URL, params: PARAMS })).toBe(false)
  })

  it('TC-TS-08: fails closed when no auth token is configured', () => {
    // An unconfigured server must reject, never accept everything.
    expect(verifyTwilioSignature({
      authToken: undefined, signature: valid, url: URL, params: PARAMS,
    })).toBe(false)
  })

  it('TC-TS-09: rejects a signature made with a different token', () => {
    const other = computeTwilioSignature('99999999999999999999999999999999', URL, PARAMS)
    expect(verifyTwilioSignature({ authToken: TOKEN, signature: other, url: URL, params: PARAMS })).toBe(false)
  })
})

describe('parseTwilioFormBody', () => {
  it('TC-TS-10: decodes form-encoded webhook bodies', () => {
    expect(parseTwilioFormBody('From=%2B16507194643&Body=STOP')).toEqual({
      From: '+16507194643',
      Body: 'STOP',
    })
  })

  it('TC-TS-11: round-trips through signing', () => {
    const raw = 'Body=STOP&From=%2B16507194643'
    const params = parseTwilioFormBody(raw)
    const signature = computeTwilioSignature(TOKEN, URL, params)
    expect(verifyTwilioSignature({ authToken: TOKEN, signature, url: URL, params })).toBe(true)
  })
})
