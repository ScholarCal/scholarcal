export type SmsPhoneStatus = {
  status: 'not_configured' | 'pending' | 'unverified' | 'verified'
  phone_number: string | null
  verified_at: string | null
  opted_in_at: string | null
  opted_out_at: string | null
  sms_enabled: boolean
  verification: {
    pending: boolean
    expires_at: string | null
    attempts_remaining: number
    resend_available_in_seconds: number
  }
}

const E164 = /^\+[1-9]\d{6,14}$/

/** Accept friendly North-American formatting while keeping the API E.164-only. */
export function normalizePhoneForApi(value: string): string {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) return `+${digits}`
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return ''
}

export function isValidPhoneInput(value: string): boolean {
  return E164.test(normalizePhoneForApi(value))
}

export function formatPhoneForDisplay(value: string): string {
  const normalized = normalizePhoneForApi(value)
  const northAmerican = normalized.match(/^\+1(\d{3})(\d{3})(\d{4})$/)
  if (northAmerican) {
    return `+1 (${northAmerican[1]}) ${northAmerican[2]}-${northAmerican[3]}`
  }
  return normalized || value
}
