import type { WebLookupProvider, WebLookupResult } from './WebLookupProvider'

/** Repeat questions are common in a conversation; a short window is plenty. */
export const DEFAULT_LOOKUP_TTL_MS = 15 * 60_000

type CacheEntry = { result: WebLookupResult; storedAt: number }

/**
 * Caches lookups for a short window.
 *
 * A decorator rather than a flag inside the client: caching is not the client's
 * job, and composing it here means tests can exercise the real provider with no
 * cache, or the cache with a stub provider, without either knowing about the
 * other.
 *
 * Only successful lookups are cached. Caching a failure would turn one timeout
 * into fifteen minutes of refusing to answer a question that would now succeed.
 */
export class CachedWebLookupProvider implements WebLookupProvider {
  private readonly entries = new Map<string, CacheEntry>()

  constructor(
    private readonly inner: WebLookupProvider,
    private readonly ttlMs: number = DEFAULT_LOOKUP_TTL_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Case and surrounding whitespace do not make it a different question. */
  private key(query: string): string {
    return query.trim().toLowerCase().replace(/\s+/g, ' ')
  }

  async lookup(query: string): Promise<WebLookupResult> {
    const key = this.key(query)
    const hit = this.entries.get(key)
    if (hit && this.now() - hit.storedAt < this.ttlMs) return hit.result

    const result = await this.inner.lookup(query)
    if (result.ok) this.entries.set(key, { result, storedAt: this.now() })
    else this.entries.delete(key)
    return result
  }
}
