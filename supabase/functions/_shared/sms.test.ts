import { describe, expect, it } from 'vitest'
import { composeReminderSms, evaluateSmsEligibility } from './sms'

const SENDABLE = {
  phone_number: '+16507194643',
  notify_sms: true,
  phone_verified_at: '2026-08-03T12:00:00.000Z',
  sms_opt_out_at: null,
}

describe('edge reminder SMS consent', () => {
  it('TC-EDGE-SMS-01: permits only a verified, enabled number', () => {
    expect(evaluateSmsEligibility(SENDABLE)).toEqual({ canSend: true, phoneNumber: '+16507194643' })
  })

  it('TC-EDGE-SMS-02: STOP outranks a stale enabled toggle', () => {
    expect(evaluateSmsEligibility({ ...SENDABLE, sms_opt_out_at: '2026-08-03T13:00:00.000Z' }))
      .toMatchObject({ canSend: false, code: 'OPTED_OUT' })
  })

  it('TC-EDGE-SMS-03: refuses an unverified number at dispatch time', () => {
    expect(evaluateSmsEligibility({ ...SENDABLE, phone_verified_at: null }))
      .toMatchObject({ canSend: false, code: 'PHONE_NOT_VERIFIED' })
  })
})

describe('edge reminder SMS composition', () => {
  it('TC-EDGE-SMS-04: identifies ScholarCal and preserves the opt-out notice', () => {
    const text = composeReminderSms({ title: 'Exam reminder', body: 'Study tonight.', includeOptOut: true })
    expect(text).toMatch(/^ScholarCal:/)
    expect(text).toContain('Reply STOP to opt out.')
    expect(text.length).toBeLessThanOrEqual(160)
  })

  it('TC-EDGE-SMS-05: trims long event text to one ordinary GSM segment', () => {
    const text = composeReminderSms({ title: 'Assignment reminder', body: 'x'.repeat(500), includeOptOut: true })
    expect(text.length).toBeLessThanOrEqual(160)
    expect(text.endsWith('Reply STOP to opt out.')).toBe(true)
  })
})
