/**
 * What valid Twilio configuration looks like, in one place.
 *
 * Presence checks are not enough here. A wrong-but-present credential fails at
 * the worst possible moment — `deliverSms` gets a 401 from Twilio and reports
 * "send failed", the webhook silently rejects every inbound STOP as unsigned,
 * and nothing anywhere says the cause was a pasted value that was never a
 * Twilio token. Shape is cheap to check and turns all of that into one clear
 * message before a single request goes out.
 *
 * The important asymmetry this module encodes: Twilio has two credential kinds
 * and they are not interchangeable.
 *
 *  - An **API Key** (SK… + secret) authenticates REST calls. It is the safer
 *    credential for sending: it is scoped and revocable without rotating the
 *    account.
 *  - The **Auth Token** authenticates REST calls *and* is the HMAC key Twilio
 *    signs inbound webhooks with. Nothing else can verify a webhook signature.
 *
 * So a deployment with only an API Key can send reminders but cannot honour a
 * STOP reply, and one with only an Auth Token can do both. Reporting that as a
 * single "configured / not configured" boolean is what lets half a system look
 * healthy while opt-out is quietly broken.
 *
 * Deliberately does not read the environment itself: callers pass values in,
 * so this is testable and so a route can validate a candidate configuration
 * without mutating process.env.
 */

export type TwilioConfigInput = {
  accountSid?: string | null
  authToken?: string | null
  apiKeySid?: string | null
  apiKeySecret?: string | null
  messagingServiceSid?: string | null
  fromNumber?: string | null
}

export type TwilioConfigProblem = {
  field: 'accountSid' | 'authToken' | 'apiKey' | 'sender'
  /** Blocks sending entirely, versus degrades one capability. */
  severity: 'error' | 'warning'
  message: string
}

export type TwilioCapabilities = {
  /** REST credentials good enough to send a message. */
  send: boolean
  /** An Auth Token is present and well-formed, so STOP replies can be trusted. */
  webhookVerification: boolean
}

export type TwilioConfigResult = {
  /** True when sending works. Webhook verification is reported separately. */
  valid: boolean
  capabilities: TwilioCapabilities
  problems: TwilioConfigProblem[]
}

/** Account SIDs are literally "AC" plus 32 hex characters. */
const ACCOUNT_SID_PATTERN = /^AC[0-9a-f]{32}$/i
/** Auth tokens are 32 hex characters, no prefix. */
const AUTH_TOKEN_PATTERN = /^[0-9a-f]{32}$/i
/** API Key SIDs are "SK" plus 32 hex characters. */
const API_KEY_SID_PATTERN = /^SK[0-9a-f]{32}$/i
/** API Key secrets are 32 alphanumeric characters — not necessarily hex. */
const API_KEY_SECRET_PATTERN = /^[A-Za-z0-9]{32}$/
/** Messaging Service SIDs are "MG" plus 32 hex characters. */
const MESSAGING_SERVICE_SID_PATTERN = /^MG[0-9a-f]{32}$/i
const E164_PATTERN = /^\+[1-9]\d{6,14}$/

/** HTTP Basic credentials for the REST API, or null when none are usable. */
export type TwilioSendCredentials = {
  username: string
  password: string
  kind: 'api_key' | 'auth_token'
}

/**
 * Choose the credential to send with.
 *
 * Prefers the API Key when both are present: it is scoped and can be revoked
 * without rotating the account's Auth Token, which every webhook signature
 * also depends on.
 */
export function resolveTwilioSendCredentials(input: TwilioConfigInput): TwilioSendCredentials | null {
  return resolveTwilioCredentialChain(input)[0] ?? null
}

/**
 * Every usable credential, best first.
 *
 * More than one exists because an API Key can be *Restricted*, and a
 * restricted key without `twilio/messaging/messages/create` authenticates
 * fine and then refuses to send — a 401 that looks identical to a bad
 * password. There is no way to detect that from the key's shape, only from
 * Twilio's answer, so the caller tries the next credential rather than
 * letting one misconfigured key take the whole channel down.
 */
export function resolveTwilioCredentialChain(input: TwilioConfigInput): TwilioSendCredentials[] {
  const chain: TwilioSendCredentials[] = []

  const apiKeySid = (input.apiKeySid ?? '').trim()
  const apiKeySecret = (input.apiKeySecret ?? '').trim()
  if (API_KEY_SID_PATTERN.test(apiKeySid) && API_KEY_SECRET_PATTERN.test(apiKeySecret)) {
    chain.push({ username: apiKeySid, password: apiKeySecret, kind: 'api_key' })
  }

  const accountSid = (input.accountSid ?? '').trim()
  const authToken = (input.authToken ?? '').trim()
  if (ACCOUNT_SID_PATTERN.test(accountSid) && AUTH_TOKEN_PATTERN.test(authToken)) {
    chain.push({ username: accountSid, password: authToken, kind: 'auth_token' })
  }

  return chain
}

/**
 * Whether a Twilio failure is about the *credential* rather than the message.
 *
 * Only these are worth retrying with a different credential. A geo-permission
 * or unregistered-campaign rejection would fail identically no matter who
 * signs it, and retrying those just doubles the latency of a certain failure.
 */
export function isTwilioAuthorizationFailure(status: number, _code?: number | null): boolean {
  // Any 401/403 is a statement about *who is asking*, so another credential is
  // exactly what might succeed. An allowlist of specific codes was too narrow:
  // a Restricted API Key missing `twilio/messaging/messages/create` returns
  // 401 with code 70051, which is not one of the obvious authentication codes
  // and would have been treated as fatal.
  return status === 401 || status === 403
}

export function validateTwilioConfig(input: TwilioConfigInput): TwilioConfigResult {
  const problems: TwilioConfigProblem[] = []
  const accountSid = (input.accountSid ?? '').trim()
  const authToken = (input.authToken ?? '').trim()
  const apiKeySid = (input.apiKeySid ?? '').trim()
  const apiKeySecret = (input.apiKeySecret ?? '').trim()
  const messagingServiceSid = (input.messagingServiceSid ?? '').trim()
  const fromNumber = (input.fromNumber ?? '').trim()

  // The account SID is always required: it is in the REST URL path even when
  // an API Key supplies the credentials.
  if (!accountSid) {
    problems.push({ field: 'accountSid', severity: 'error', message: 'TWILIO_ACCOUNT_SID is not set' })
  } else if (!ACCOUNT_SID_PATTERN.test(accountSid)) {
    problems.push({
      field: 'accountSid',
      severity: 'error',
      message: 'TWILIO_ACCOUNT_SID must be "AC" followed by 32 hex characters (Console → Account Info)',
    })
  }

  const hasApiKeyHalf = Boolean(apiKeySid || apiKeySecret)
  if (hasApiKeyHalf) {
    if (!API_KEY_SID_PATTERN.test(apiKeySid)) {
      problems.push({
        field: 'apiKey',
        severity: 'error',
        message: 'TWILIO_API_KEY_SID must be "SK" followed by 32 hex characters',
      })
    }
    if (!API_KEY_SECRET_PATTERN.test(apiKeySecret)) {
      problems.push({
        field: 'apiKey',
        severity: 'error',
        message: `TWILIO_API_KEY_SECRET must be the 32-character secret shown once when the key was created${
          apiKeySecret ? ` (got ${apiKeySecret.length} characters)` : ''}`,
      })
    }
  }

  const credentials = resolveTwilioSendCredentials(input)
  const authTokenUsable = AUTH_TOKEN_PATTERN.test(authToken)

  if (!credentials) {
    problems.push({
      field: 'authToken',
      severity: 'error',
      message: 'No usable Twilio credentials. Set TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET, '
        + 'or TWILIO_AUTH_TOKEN (32 hex characters from Console → Account Info).',
    })
  } else if (!authTokenUsable) {
    // Sending works, opt-out does not. A warning rather than an error, because
    // failing the whole configuration here would stop reminders that are
    // otherwise perfectly deliverable.
    problems.push({
      field: 'authToken',
      severity: 'warning',
      message: authToken
        ? `TWILIO_AUTH_TOKEN must be exactly 32 hex characters (got ${authToken.length}). `
          + 'Sending works via the API Key, but inbound STOP replies cannot be verified until '
          + 'the real Auth Token from Console → Account Info is set.'
        : 'TWILIO_AUTH_TOKEN is not set. Sending works via the API Key, but inbound STOP '
          + 'replies cannot be verified without it.',
    })
  }

  if (!messagingServiceSid && !fromNumber) {
    problems.push({
      field: 'sender',
      severity: 'error',
      message: 'Set TWILIO_MESSAGING_SERVICE_SID (preferred) or TWILIO_FROM_NUMBER',
    })
  } else if (messagingServiceSid && !MESSAGING_SERVICE_SID_PATTERN.test(messagingServiceSid)) {
    problems.push({
      field: 'sender',
      severity: 'error',
      message: 'TWILIO_MESSAGING_SERVICE_SID must be "MG" followed by 32 hex characters',
    })
  } else if (!messagingServiceSid && fromNumber && !E164_PATTERN.test(fromNumber)) {
    problems.push({
      field: 'sender',
      severity: 'error',
      message: 'TWILIO_FROM_NUMBER must be E.164, e.g. +16507194643',
    })
  }

  const blocking = problems.filter((problem) => problem.severity === 'error')
  return {
    valid: blocking.length === 0,
    capabilities: {
      send: blocking.length === 0 && credentials !== null,
      webhookVerification: authTokenUsable,
    },
    problems,
  }
}

/** Read and validate the ambient configuration. */
export function twilioConfigFromEnv(): TwilioConfigResult {
  return validateTwilioConfig(twilioEnvInput())
}

/** The environment values this module reads, gathered in one place. */
export function twilioEnvInput(): TwilioConfigInput {
  return {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    apiKeySid: process.env.TWILIO_API_KEY_SID,
    // TWILIO_CLIENT_SECRET is accepted as an alias because that is what the
    // Twilio console labels the value on the API Key creation screen.
    apiKeySecret: process.env.TWILIO_API_KEY_SECRET ?? process.env.TWILIO_CLIENT_SECRET,
    messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID,
    fromNumber: process.env.TWILIO_FROM_NUMBER,
  }
}

/** One-line summary of blocking problems, or null when sending works. */
export function twilioConfigSummary(result: TwilioConfigResult): string | null {
  const blocking = result.problems.filter((problem) => problem.severity === 'error')
  if (blocking.length === 0) return null
  return blocking.map((problem) => problem.message).join(' ')
}

/** Non-blocking problems worth showing an operator. */
export function twilioConfigWarnings(result: TwilioConfigResult): string[] {
  return result.problems.filter((problem) => problem.severity === 'warning').map((problem) => problem.message)
}
