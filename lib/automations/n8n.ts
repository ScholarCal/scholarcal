import crypto from 'crypto'

const N8N_BASE_URL = process.env.N8N_BASE_URL
const N8N_API_KEY = process.env.N8N_API_KEY
const N8N_WEBHOOK_SECRET = process.env.N8N_WEBHOOK_SECRET
const N8N_WEBHOOK_PATH = process.env.N8N_WEBHOOK_PATH ?? 'smartcalendar/automation-run'
const N8N_USE_TEST_WEBHOOK = process.env.N8N_USE_TEST_WEBHOOK === 'true'
const N8N_AUTH_HEADER_NAME = process.env.N8N_AUTH_HEADER_NAME
const N8N_AUTH_HEADER_VALUE = process.env.N8N_AUTH_HEADER_VALUE

export function n8nConfigured() {
  return Boolean(N8N_BASE_URL && N8N_WEBHOOK_SECRET)
}

export function createExecutionSignature(body: string): string {
  if (!N8N_WEBHOOK_SECRET) return ''
  return crypto.createHmac('sha256', N8N_WEBHOOK_SECRET).update(body).digest('hex')
}

export function verifyExecutionSignature(body: string, signature?: string | null): boolean {
  if (!N8N_WEBHOOK_SECRET) return false
  if (!signature) return false
  if (signature === N8N_WEBHOOK_SECRET) return true
  const expected = createExecutionSignature(body)
  const sigBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)
  if (sigBuffer.length !== expectedBuffer.length) return false
  return crypto.timingSafeEqual(sigBuffer, expectedBuffer)
}

export async function triggerN8nAutomationRun(payload: Record<string, unknown>) {
  if (!N8N_BASE_URL) {
    throw new Error('N8N_BASE_URL is not configured')
  }

  const body = JSON.stringify(payload)
  const signature = createExecutionSignature(body)
  const webhookPrefix = N8N_USE_TEST_WEBHOOK ? 'webhook-test' : 'webhook'
  const endpoint = `${N8N_BASE_URL}/${webhookPrefix}/${N8N_WEBHOOK_PATH}`.replace(/([^:]\/)\/+/g, '$1')
  const makeHeaders = (authValue?: string) => ({
    'Content-Type': 'application/json',
    'X-SmartCalendar-Signature': signature,
    ...(N8N_API_KEY ? { 'X-N8N-API-KEY': N8N_API_KEY } : {}),
    ...(N8N_AUTH_HEADER_NAME && authValue
      ? { [N8N_AUTH_HEADER_NAME]: authValue }
      : {}),
  })

  // Try auth patterns in order until one succeeds:
  // 1. Configured header name + value as-is
  // 2. Authorization: Bearer <value>  (if not already Bearer-prefixed)
  // 3. No auth at all (n8n webhook may have no auth configured)
  const authAttempts: Array<string | undefined> = [N8N_AUTH_HEADER_VALUE]
  if (
    N8N_AUTH_HEADER_NAME?.toLowerCase() === 'authorization' &&
    N8N_AUTH_HEADER_VALUE &&
    !N8N_AUTH_HEADER_VALUE.toLowerCase().startsWith('bearer ')
  ) {
    authAttempts.push(`Bearer ${N8N_AUTH_HEADER_VALUE}`)
  }

  let res: Response | undefined
  let lastText = ''

  for (const authValue of authAttempts) {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: makeHeaders(authValue),
      body,
    })

    if (res.ok || res.status !== 403) break
    lastText = await res.text()
    console.warn(`[n8n] 403 with auth value ${authValue ? `"${authValue.slice(0, 12)}..."` : '(none)'}, trying next`)
  }

  if (!res!.ok) {
    const text = lastText || await res!.text()
    if (res!.status === 404 && !N8N_USE_TEST_WEBHOOK) {
      throw new Error(
        `n8n trigger failed (404): webhook not registered. Activate workflow or set N8N_USE_TEST_WEBHOOK=true. Raw: ${text}`,
      )
    }
    throw new Error(`n8n trigger failed (${res!.status}): ${text}`)
  }

  return res.json().catch(() => ({}))
}
