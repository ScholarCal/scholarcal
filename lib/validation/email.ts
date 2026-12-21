import { z } from 'zod'

const emailSchema = z.string().trim().toLowerCase().email()

/**
 * True only once an address has a local part, "@", and a dotted domain —
 * gates network calls until typing is actually finished, not on every keystroke.
 */
export function isCompleteEmail(value: string): boolean {
  return emailSchema.safeParse(value).success
}

export function normalizeEmail(value: string): string {
  const result = emailSchema.safeParse(value)
  return result.success ? result.data : value.trim().toLowerCase()
}
