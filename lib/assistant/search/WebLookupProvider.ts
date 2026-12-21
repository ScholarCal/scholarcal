import type { WebLookupResult } from '../webLookup'

/**
 * A source of external facts.
 *
 * The assistant depends on this interface rather than on OpenAI, so swapping the
 * hosted `web_search_preview` tool for Brave, Exa, Gemini or an OpenRouter model
 * later means adding one class, not editing the scheduling route.
 *
 * Deliberately one method. A caller that only looks things up should not have to
 * know about caching, cost, models or transport.
 */
export interface WebLookupProvider {
  lookup(query: string): Promise<WebLookupResult>
}

export type { WebLookupResult }
