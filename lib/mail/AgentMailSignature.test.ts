import { describe, expect, it } from 'vitest'
import { AgentMailSignature } from './AgentMailSignature'

const BODY = 'Hello,\n\nWould Tuesday at 3pm work?\n\nBest,\n[Your name]'

describe('AgentMailSignature', () => {
  it('TC-MAIL-S1: every agent email ends with the same attribution line', () => {
    const signature = new AgentMailSignature('Ethan')
    expect(signature.sign(BODY)).toBe(
      'Hello,\n\nWould Tuesday at 3pm work?\n\nBest,\nEthan\n\n--\nThis message was sent by Ethan\'s ScholarCal agent.',
    )
  })

  it('TC-MAIL-S2: replaces a bare "Sent by ScholarCal." instead of stacking on it', () => {
    // The A2A fallback's hardcoded line — the one that read as anonymous.
    const signed = new AgentMailSignature('Ethan').sign(
      'Hello,\n\nWould Tuesday work?\n\n—\nSent by ScholarCal.',
    )
    expect(signed).not.toMatch(/Sent by ScholarCal\.$/)
    expect(signed.match(/ScholarCal agent\./g)).toHaveLength(1)
    expect(signed).toBe('Hello,\n\nWould Tuesday work?\n\n--\nThis message was sent by Ethan\'s ScholarCal agent.')
  })

  it('TC-MAIL-S3: signing twice changes nothing the second time', () => {
    const signature = new AgentMailSignature('Ethan')
    const once = signature.sign(BODY)
    expect(signature.sign(once)).toBe(once)
  })

  it('TC-MAIL-S4: the possessive follows one rule, including names ending in s', () => {
    // The negotiator built this inline and produced "Chris's"; the canonical
    // formatter produces "Chris'". One of them had to win.
    expect(new AgentMailSignature('Chris').disclosure)
      .toBe("This message was sent by Chris' ScholarCal agent.")
    expect(new AgentMailSignature('Ethan').disclosure)
      .toBe("This message was sent by Ethan's ScholarCal agent.")
  })

  it('TC-MAIL-S5: an unresolvable name still produces an agent attribution', () => {
    const signed = new AgentMailSignature(null).sign(BODY)
    expect(signed).toContain('This message was sent by your ScholarCal agent.')
    // And never ships the placeholder.
    expect(signed).not.toContain('[Your name]')
  })

  it('TC-MAIL-S6: an older attribution from a different person is replaced, not kept', () => {
    const signed = new AgentMailSignature('Ethan').sign(
      'Hi,\n\nSee below.\n\n--\nThis message was sent by Storm\'s ScholarCal agent.',
    )
    expect(signed).not.toContain('Storm')
    expect(signed.match(/ScholarCal agent\./g)).toHaveLength(1)
  })

  it('TC-MAIL-S7: reads the name from an auth user the way the send routes do', () => {
    const signature = AgentMailSignature.forAuthUser({
      email: 'ethan.risden@example.com',
      user_metadata: { full_name: 'Ethan Risden' },
    })
    expect(signature.name).toBe('Ethan Risden')
    expect(signature.disclosure).toBe("This message was sent by Ethan Risden's ScholarCal agent.")
  })

  it('TC-MAIL-S8: falls back to the email local part when no name is set', () => {
    const signature = AgentMailSignature.forAuthUser({ email: 'storm.miller@example.com' })
    expect(signature.name).toBe('Storm Miller')
  })

  it('TC-MAIL-S9: an empty body still carries the attribution', () => {
    expect(new AgentMailSignature('Ethan').sign('')).toBe(
      "\n\n--\nThis message was sent by Ethan's ScholarCal agent.",
    )
  })
})
