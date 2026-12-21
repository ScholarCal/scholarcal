/**
 * Retries an async function with exponential backoff.
 *
 * Only retries on retryable errors (429 rate-limit, 5xx transient).
 * Never retries on 401, 403, or 400 — those require user action.
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 2000,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn()
    } catch (err: unknown) {
      lastError = err
      const shouldRetry = isRetryableError(err) && attempt < maxAttempts
      if (!shouldRetry) break
      await delay(baseDelayMs * 2 ** (attempt - 1))
    }
  }
  throw lastError
}

function isRetryableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  // Canvas fetchJson throws "CANVAS_API_ERROR:<status>"
  const match = err.message.match(/CANVAS_API_ERROR:(\d+)/)
  if (match) {
    const status = Number(match[1])
    return status === 429 || (status >= 500 && status <= 599)
  }
  // Google fetchJson throws "GOOGLE_API_ERROR:<status>" or "GOOGLE_MAIL_ERROR:<status>"
  const googleMatch = err.message.match(/GOOGLE_(?:API|MAIL)_ERROR:(\d+)/)
  if (googleMatch) {
    const status = Number(googleMatch[1])
    return status === 429 || (status >= 500 && status <= 599)
  }
  return false
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
