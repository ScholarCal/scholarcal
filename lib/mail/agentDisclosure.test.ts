import { describe, expect, it } from 'vitest'
import {
  appendScholarCalAgentDisclosure,
  formatScholarCalAgentDisclosure,
  getMailAgentSenderName,
} from './agentDisclosure'

describe('mail agent disclosure', () => {
  it('TC-MAD-01: formats named sender attribution', () => {
    expect(formatScholarCalAgentDisclosure('Ethan')).toBe(
      "This message was sent by Ethan's ScholarCal agent."
    )
  })

  it('TC-MAD-02: formats possessive names ending in s', () => {
    expect(formatScholarCalAgentDisclosure('James')).toBe(
      "This message was sent by James' ScholarCal agent."
    )
  })

  it('TC-MAD-03: falls back to generic attribution', () => {
    expect(formatScholarCalAgentDisclosure(null)).toBe(
      'This message was sent by your ScholarCal agent.'
    )
  })

  it('TC-MAD-04: appends attribution once', () => {
    const body = appendScholarCalAgentDisclosure('Hello', 'Ethan')
    expect(body).toBe("Hello\n\n--\nThis message was sent by Ethan's ScholarCal agent.")
    expect(appendScholarCalAgentDisclosure(body, 'Ethan')).toBe(body)
  })

  it('TC-MAD-05: reads sender name from auth metadata', () => {
    expect(getMailAgentSenderName({
      email: 'ethan@example.com',
      user_metadata: { full_name: 'Ethan Risden' },
    })).toBe('Ethan Risden')
  })

  it('TC-MAD-06: reads sender name from provider identity data when metadata is missing', () => {
    expect(getMailAgentSenderName({
      email: 'ethan@example.com',
      user_metadata: {},
      identities: [{ identity_data: { full_name: 'Ethan Risden' } }],
    })).toBe('Ethan Risden')
  })
})
