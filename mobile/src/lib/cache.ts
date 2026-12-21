const PREFIX = 'scholarcal.mobile.v1.'

export type CachedValue<T> = { data: T; savedAt: string }

export function scopedCacheKey(userId: string, resource: string): string {
  return `${userId}.${resource}`
}

export function readCache<T>(key: string): CachedValue<T> | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${key}`)
    if (!raw) return null
    const value = JSON.parse(raw) as CachedValue<T>
    if (!value || !Array.isArray(value.data) || typeof value.savedAt !== 'string') return null
    return value
  } catch {
    return null
  }
}

/**
 * Caching is best-effort, and a failure to cache must never break the screen
 * that was only trying to remember something.
 *
 * `readCache` was guarded and this was not, so a full origin quota — reachable
 * with a few hundred events and a dozen cached notes, since note bodies are
 * stored whole — threw `QuotaExceededError` out of a `setState` updater during
 * render. With no error boundary above it, that blanked the entire app.
 *
 * On a quota failure the stale entry for this key is dropped, so the next write
 * has room and the app recovers on its own rather than failing forever.
 */
export function writeCache<T>(key: string, data: T): CachedValue<T> {
  const value = { data, savedAt: new Date().toISOString() }
  const storageKey = `${PREFIX}${key}`
  try {
    localStorage.setItem(storageKey, JSON.stringify(value))
  } catch {
    try {
      localStorage.removeItem(storageKey)
    } catch {
      // Storage is unavailable entirely (private mode, blocked site data).
      // The caller still gets its value; only the persistence is lost.
    }
  }
  return value
}
