import { describe, expect, it } from 'vitest'
import { evaluateSmsConsent } from './smsConsent'
import { smsEncoding, smsLength, smsSegments } from './smsMessage'
import {
  composeReminderSms,
  evaluateSmsEligibility,
  smsBillableLength,
  smsIsGsm7,
} from '../../supabase/functions/_shared/sms'

/**
 * The SMS rules exist twice: once in lib/ for the Next.js paths, once in
 * supabase/functions/_shared/ for the Deno cron that actually delivers
 * production reminders. They cannot share a module across those runtimes.
 *
 * They can share a specification. If these drift, a reminder that the app
 * says it will send is not the reminder that gets sent — or worse, one side
 * lets through a message the other would have blocked on consent grounds.
 */

const CONSENT_CASES = [
  { label: 'fully consented', row: { phone_number: '+16507194643', notify_sms: true, phone_verified_at: '2026-08-01T00:00:00Z', sms_opt_out_at: null } },
  { label: 'no number', row: {} },
  { label: 'malformed number', row: { phone_number: '650-719-4643', notify_sms: true, phone_verified_at: '2026-08-01T00:00:00Z' } },
  { label: 'unverified', row: { phone_number: '+16507194643', notify_sms: true, phone_verified_at: null } },
  { label: 'opted out', row: { phone_number: '+16507194643', notify_sms: true, phone_verified_at: '2026-08-01T00:00:00Z', sms_opt_out_at: '2026-08-02T00:00:00Z' } },
  { label: 'toggle off', row: { phone_number: '+16507194643', notify_sms: false, phone_verified_at: '2026-08-01T00:00:00Z' } },
  { label: 'opted out and unverified', row: { phone_number: '+16507194643', notify_sms: true, phone_verified_at: null, sms_opt_out_at: '2026-08-02T00:00:00Z' } },
]

describe('SMS consent parity between Node and Deno implementations', () => {
  for (const { label, row } of CONSENT_CASES) {
    it(`TC-PAR-consent: agrees on "${label}"`, () => {
      const node = evaluateSmsConsent(row)
      const deno = evaluateSmsEligibility(row)

      expect(deno.canSend).toBe(node.canSend)
      if (node.canSend && deno.canSend) {
        expect(deno.phoneNumber).toBe(node.phoneNumber)
      }
    })
  }

  it('TC-PAR-01: both refuse a null settings row rather than assuming consent', () => {
    expect(evaluateSmsConsent(null).canSend).toBe(false)
    expect(evaluateSmsEligibility(null).canSend).toBe(false)
  })

  it('TC-PAR-02: both rank opt-out above the toggle', () => {
    // Re-enabling notify_sms must not resume messaging someone who said STOP.
    const row = {
      phone_number: '+16507194643',
      notify_sms: true,
      phone_verified_at: '2026-08-01T00:00:00Z',
      sms_opt_out_at: '2026-08-02T00:00:00Z',
    }
    const node = evaluateSmsConsent(row)
    const deno = evaluateSmsEligibility(row)
    expect(node.canSend).toBe(false)
    expect(deno.canSend).toBe(false)
    if (!node.canSend) expect(node.reason).toBe('opted_out')
    if (!deno.canSend) expect(deno.code).toBe('OPTED_OUT')
  })
})

const ENCODING_CASES = [
  'Reminder: Stats Exam starts in 30 minutes.',
  'Hanna’s call',            // curly apostrophe forces UCS-2 before normalization
  'Cost: €5',                // GSM-7 extended, two positions
  'Привет',                  // UCS-2
  '[brackets] and {braces}', // extended characters
  'a'.repeat(200),
]

describe('SMS encoding parity', () => {
  for (const sample of ENCODING_CASES) {
    it(`TC-PAR-encoding: agrees on ${JSON.stringify(sample.slice(0, 24))}`, () => {
      expect(smsIsGsm7(sample)).toBe(smsEncoding(sample) === 'GSM-7')
      expect(smsBillableLength(sample)).toBe(smsLength(sample))
    })
  }
})

describe('composed reminders stay within one segment on both sides', () => {
  const REMINDERS = [
    { title: 'Reminder: Stats Exam', body: 'Stats Exam starts in 30 minutes.' },
    { title: 'Reminder: Hanna’s call', body: 'Starts in 30 minutes — don’t be late…' },
    { title: 'Reminder', body: 'x'.repeat(400) },
    { title: 'z'.repeat(200), body: 'anything' },
  ]

  for (const reminder of REMINDERS) {
    it(`TC-PAR-compose: one segment for ${JSON.stringify(reminder.title.slice(0, 20))}`, () => {
      const deno = composeReminderSms({ ...reminder, includeOptOut: true })
      // The cost guarantee is what has to match, not the exact prose.
      expect(smsSegments(deno)).toBe(1)
      expect(deno).toContain('Reply STOP to opt out.')
      expect(deno.startsWith('ScholarCal')).toBe(true)
    })
  }

  it('TC-PAR-03: does not double the brand when the title already has it', () => {
    expect(composeReminderSms({ title: 'ScholarCal: Reminder', body: 'Soon.' }))
      .not.toContain('ScholarCal: ScholarCal')
  })

  it('TC-PAR-04: keeps an invitation response URL intact inside one segment', () => {
    const url = 'https://scholarcal.com/i/abc_123-XYZ'
    const deno = composeReminderSms({
      title: 'Event invitation',
      body: 'Ada invited you to Research sync',
      url,
      includeOptOut: true,
    })
    expect(deno).toContain(url)
    expect(smsSegments(deno)).toBe(1)
  })
})
