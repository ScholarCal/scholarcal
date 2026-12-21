import { describe, expect, it } from 'vitest'
import {
  canSendSms,
  classifyInboundSms,
  evaluateSmsConsent,
  resolveInboundSmsIntent,
} from './smsConsent'

const VERIFIED = {
  phone_number: '+16507194643',
  notify_sms: true,
  phone_verified_at: '2026-08-01T00:00:00Z',
  sms_opt_out_at: null,
}

describe('evaluateSmsConsent', () => {
  it('TC-SC-01: allows a verified, opted-in, well-formed number', () => {
    expect(evaluateSmsConsent(VERIFIED)).toEqual({ canSend: true, phoneNumber: '+16507194643' })
  })

  it('TC-SC-02: refuses an unverified number even when SMS is enabled', () => {
    const state = evaluateSmsConsent({ ...VERIFIED, phone_verified_at: null })
    expect(state).toEqual({ canSend: false, reason: 'phone_not_verified' })
  })

  it('TC-SC-03: an opt-out outranks the account setting', () => {
    // Re-enabling the toggle must not resume messaging someone who said STOP.
    const state = evaluateSmsConsent({ ...VERIFIED, sms_opt_out_at: '2026-08-02T00:00:00Z' })
    expect(state).toEqual({ canSend: false, reason: 'opted_out' })
  })

  it('TC-SC-04: refuses a non-E.164 number', () => {
    expect(evaluateSmsConsent({ ...VERIFIED, phone_number: '650-719-4643' }))
      .toEqual({ canSend: false, reason: 'invalid_phone_format' })
  })

  it('TC-SC-05: refuses when the user turned SMS off', () => {
    expect(evaluateSmsConsent({ ...VERIFIED, notify_sms: false }))
      .toEqual({ canSend: false, reason: 'sms_disabled' })
  })

  it('TC-SC-06: refuses a missing settings row rather than assuming consent', () => {
    expect(canSendSms(null)).toBe(false)
    expect(canSendSms(undefined)).toBe(false)
    expect(canSendSms({})).toBe(false)
  })
})

describe('classifyInboundSms', () => {
  it('TC-SC-07: recognizes every Twilio STOP keyword', () => {
    for (const word of ['STOP', 'stop', 'StopAll', 'UNSUBSCRIBE', 'cancel', 'END', 'quit']) {
      expect(classifyInboundSms(word)).toBe('opt_out')
    }
  })

  it('TC-SC-08: tolerates punctuation and whitespace around the keyword', () => {
    expect(classifyInboundSms('  STOP! ')).toBe('opt_out')
    expect(classifyInboundSms('Stop.')).toBe('opt_out')
  })

  it('TC-SC-09: recognizes opt-in and help', () => {
    expect(classifyInboundSms('START')).toBe('opt_in')
    expect(classifyInboundSms('unstop')).toBe('opt_in')
    expect(classifyInboundSms('HELP')).toBe('help')
  })

  it('TC-SC-10: does not treat ordinary replies as commands', () => {
    expect(classifyInboundSms('stop by at 5?')).toBe('none')
    expect(classifyInboundSms('yes that works')).toBe('none')
    expect(classifyInboundSms('')).toBe('none')
  })
})

describe('resolveInboundSmsIntent', () => {
  it('TC-SC-11: trusts Twilio\'s OptOutType for each classification', () => {
    expect(resolveInboundSmsIntent({ OptOutType: 'STOP' })).toBe('opt_out')
    expect(resolveInboundSmsIntent({ OptOutType: 'START' })).toBe('opt_in')
    expect(resolveInboundSmsIntent({ OptOutType: 'HELP' })).toBe('help')
  })

  it('TC-SC-12: OptOutType wins when the body disagrees', () => {
    // Twilio has already blocked delivery on its own classification; our
    // database has to agree or the settings page starts lying.
    expect(resolveInboundSmsIntent({ OptOutType: 'STOP', Body: 'please stop by later' }))
      .toBe('opt_out')
    expect(resolveInboundSmsIntent({ OptOutType: 'START', Body: 'STOP' })).toBe('opt_in')
  })

  it('TC-SC-13: falls back to the body when OptOutType is absent or blank', () => {
    expect(resolveInboundSmsIntent({ Body: 'STOP' })).toBe('opt_out')
    expect(resolveInboundSmsIntent({ OptOutType: '', Body: 'START' })).toBe('opt_in')
    expect(resolveInboundSmsIntent({ OptOutType: null, Body: 'HELP' })).toBe('help')
  })

  it('TC-SC-14: is case- and whitespace-insensitive about OptOutType', () => {
    expect(resolveInboundSmsIntent({ OptOutType: ' stop ' })).toBe('opt_out')
  })

  it('TC-SC-15: reports no intent for an ordinary reply or a missing payload', () => {
    expect(resolveInboundSmsIntent({ Body: 'sounds good' })).toBe('none')
    expect(resolveInboundSmsIntent({})).toBe('none')
    expect(resolveInboundSmsIntent(null)).toBe('none')
  })
})
