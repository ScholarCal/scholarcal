export type EarlySupporterRecipient = {
  name: string
  email: string
  acceptOfferUrl: string
  unsubscribeUrl: string
  offerExpiryDate: string
}

const FIELDS = ['RECIPIENT_NAME', 'ACCEPT_OFFER_URL', 'UNSUBSCRIBE_URL', 'OFFER_EXPIRY_DATE'] as const

function html(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

/** Builds one personalized message and refuses incomplete campaign data. */
export class EarlySupporterEmailComposer {
  constructor(
    private readonly htmlTemplate: string,
    private readonly textTemplate: string,
  ) {}

  compose(recipient: EarlySupporterRecipient) {
    const values = {
      RECIPIENT_NAME: recipient.name.trim(),
      ACCEPT_OFFER_URL: recipient.acceptOfferUrl.trim(),
      UNSUBSCRIBE_URL: recipient.unsubscribeUrl.trim(),
      OFFER_EXPIRY_DATE: recipient.offerExpiryDate.trim(),
    }
    if (!values.RECIPIENT_NAME) throw new Error(`Recipient name is required for ${recipient.email}`)
    if (!values.OFFER_EXPIRY_DATE) throw new Error(`Offer expiry date is required for ${recipient.email}`)
    if (!/^https:\/\/scholarcal\.com\/offer\/early-supporter\?token=/.test(values.ACCEPT_OFFER_URL)) {
      throw new Error(`Invalid offer URL for ${recipient.email}`)
    }
    if (!/^https:\/\/scholarcal\.com\/api\/campaigns\/unsubscribe\?token=/.test(values.UNSUBSCRIBE_URL)) {
      throw new Error(`Invalid unsubscribe URL for ${recipient.email}`)
    }

    let bodyHtml = this.htmlTemplate
    let body = this.textTemplate
    for (const field of FIELDS) {
      bodyHtml = bodyHtml.replaceAll(`{{${field}}}`, html(values[field]))
      body = body.replaceAll(`{{${field}}}`, values[field])
    }
    if (/{{[A-Z0-9_]+}}/.test(bodyHtml) || /{{[A-Z0-9_]+}}/.test(body)) {
      throw new Error(`Unresolved campaign field for ${recipient.email}`)
    }
    return {
      to: [recipient.email.trim().toLowerCase()],
      subject: 'A thank-you gift: two months of ScholarCal on us',
      body,
      bodyHtml,
      from: 'ScholarCal <hello@scholarcal.com>',
      replyTo: 'hello@scholarcal.com',
      headers: {
        'List-Unsubscribe': `<${values.UNSUBSCRIBE_URL}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }
  }
}
