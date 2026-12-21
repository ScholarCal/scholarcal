import {
  isTwilioAuthorizationFailure,
  resolveTwilioCredentialChain,
  twilioConfigSummary,
  twilioEnvInput,
  validateTwilioConfig,
} from './twilioConfig'

export type SmsResult = {
  success: boolean
  provider_message_id: string | null
  error: string | null
}

const E164_REGEX = /^\+[1-9]\d{6,14}$/

export function isValidE164PhoneNumber(value: string): boolean {
  return E164_REGEX.test(value.trim())
}

export async function deliverSms(to: string, body: string): Promise<SmsResult> {
  const input = twilioEnvInput()
  const { accountSid, messagingServiceSid, fromNumber } = {
    accountSid: input.accountSid ?? '',
    messagingServiceSid: input.messagingServiceSid ?? '',
    fromNumber: input.fromNumber ?? '',
  }

  // Validate shape, not just presence. A malformed-but-present credential
  // otherwise surfaces as an opaque Twilio 401 with no indication that the
  // cause was a pasted value that was never a Twilio token.
  const config = validateTwilioConfig(input)
  if (!config.valid) {
    return {
      success: false,
      provider_message_id: null,
      error: `Twilio is not configured correctly. ${twilioConfigSummary(config)}`,
    }
  }

  // Best credential first; see resolveTwilioCredentialChain for why there can
  // be more than one worth trying.
  const chain = resolveTwilioCredentialChain(input)
  if (chain.length === 0) {
    return { success: false, provider_message_id: null, error: 'No usable Twilio credentials' }
  }

  if (!isValidE164PhoneNumber(to)) {
    return { success: false, provider_message_id: null, error: 'Recipient phone must be E.164 format (e.g. +13055551234)' }
  }

  const params = new URLSearchParams()
  params.set('To', to)
  params.set('Body', body)
  if (messagingServiceSid) {
    params.set('MessagingServiceSid', messagingServiceSid)
  } else if (fromNumber) {
    params.set('From', fromNumber)
  }

  let lastError = 'Twilio request failed'

  for (const [index, credentials] of chain.entries()) {
    // The account SID stays in the URL path even when an API Key authenticates.
    const auth = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')

    try {
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      })

      const payload = await response.json().catch(() => ({})) as Record<string, unknown>

      if (response.ok) {
        const sid = typeof payload.sid === 'string' ? payload.sid : null
        if (index > 0) {
          // Falling back kept the reminder alive, but the preferred credential
          // is misconfigured and someone has to hear about it.
          console.warn('[deliverSms] preferred Twilio credential rejected; sent with fallback', {
            rejected: chain[0].kind,
            used: credentials.kind,
          })
        }
        return { success: true, provider_message_id: sid, error: null }
      }

      const code = typeof payload.code === 'number' ? payload.code : null
      lastError = typeof payload.message === 'string'
        ? payload.message
        : `Twilio send failed (${response.status})`

      // Anything that is not credential-scoped will fail the same way for
      // every credential — stop rather than repeating a certain failure.
      if (!isTwilioAuthorizationFailure(response.status, code)) break
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Twilio request failed'
      break
    }
  }

  return { success: false, provider_message_id: null, error: lastError }
}
