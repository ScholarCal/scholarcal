import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * NTF-013: the Deno reminders-dispatch edge function cannot be imported under
 * vitest (jsr:/npm: specifiers), so this contract pins its email sender on the
 * source text: the fallback From is the no-reply on the Resend-verified
 * send.scholarcal.com domain, and REMINDER_REPLY_TO is honoured when set.
 */
const source = readFileSync(
  path.resolve(__dirname, '../../supabase/functions/reminders-dispatch/index.ts'),
  'utf8',
)

const emailSender = source.slice(source.indexOf('async function deliverEmailReminder'))

describe('reminders-dispatch email sender (NTF-013)', () => {
  it('TC-NTF013-01: falls back to the ScholarCal no-reply on send.scholarcal.com, never scholarcal.ai', () => {
    expect(emailSender).toContain(
      "Deno.env.get('REMINDER_FROM_EMAIL') ?? 'ScholarCal <noreply@send.scholarcal.com>'",
    )
    expect(source).not.toMatch(/@scholarcal\.ai/)
  })

  it('TC-NTF013-02: sends reply_to from REMINDER_REPLY_TO only when it is set', () => {
    expect(emailSender).toMatch(/const replyTo = Deno\.env\.get\('REMINDER_REPLY_TO'\)\?\.trim\(\)/)
    expect(emailSender).toMatch(/\.\.\.\(replyTo \? \{ reply_to: replyTo \} : \{\}\)/)
  })
})
