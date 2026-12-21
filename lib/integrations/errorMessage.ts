type ErrorLike = {
  message?: unknown
  code?: unknown
  details?: unknown
  hint?: unknown
  status?: unknown
}

/**
 * Supabase/PostgREST errors are plain objects rather than Error instances.
 * Keep their useful diagnostics without leaking arbitrary serialized objects.
 */
export function integrationErrorMessage(error: unknown, fallback = 'Unhandled integration error'): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  if (!error || typeof error !== 'object') return fallback

  const value = error as ErrorLike
  const message = typeof value.message === 'string' ? value.message.trim() : ''
  const details = typeof value.details === 'string' ? value.details.trim() : ''
  const hint = typeof value.hint === 'string' ? value.hint.trim() : ''
  const code = value.code == null ? '' : String(value.code).trim()
  const status = value.status == null ? '' : String(value.status).trim()

  const primary = message || fallback
  const context = [
    code ? `code=${code}` : '',
    status ? `status=${status}` : '',
    details && details !== message ? details : '',
    hint && hint !== message && hint !== details ? `hint=${hint}` : '',
  ].filter(Boolean)

  return context.length > 0 ? `${primary} (${context.join('; ')})` : primary
}
