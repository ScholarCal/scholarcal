import { describe, expect, it } from 'vitest'
import { EarlySupporterEmailComposer } from './EarlySupporterEmailComposer'

const composer = new EarlySupporterEmailComposer(
  '<p>Hi {{RECIPIENT_NAME}}</p><a href="{{ACCEPT_OFFER_URL}}">Accept</a><a href="{{UNSUBSCRIBE_URL}}">Stop</a><p>{{OFFER_EXPIRY_DATE}}</p>',
  'Hi {{RECIPIENT_NAME}}\n{{ACCEPT_OFFER_URL}}\n{{UNSUBSCRIBE_URL}}\n{{OFFER_EXPIRY_DATE}}',
)
const recipient = {
  name: 'Ari & Sam', email: 'USER@example.com',
  acceptOfferUrl: `https://scholarcal.com/offer/early-supporter?token=${'a'.repeat(32)}`,
  unsubscribeUrl: `https://scholarcal.com/api/campaigns/unsubscribe?token=${'b'.repeat(32)}`,
  offerExpiryDate: 'October 19, 2026',
}

describe('EarlySupporterEmailComposer', () => {
  it('personalizes both alternatives and emits one-click headers', () => {
    const message = composer.compose(recipient)
    expect(message.to).toEqual(['user@example.com'])
    expect(message.body).toContain('Hi Ari & Sam')
    expect(message.bodyHtml).toContain('Hi Ari &amp; Sam')
    expect(message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(message.bodyHtml).not.toMatch(/{{[A-Z0-9_]+}}/)
  })

  it('refuses a nameless recipient and off-domain actions', () => {
    expect(() => composer.compose({ ...recipient, name: '' })).toThrow('Recipient name is required')
    expect(() => composer.compose({ ...recipient, acceptOfferUrl: 'https://example.com/claim' })).toThrow('Invalid offer URL')
  })
})
