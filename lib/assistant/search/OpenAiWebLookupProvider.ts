import { performWebLookup, type WebLookupResult } from '../webLookup'
import type { WebLookupProvider } from './WebLookupProvider'

/**
 * The existing OpenAI-hosted search, behind the provider interface.
 *
 * Intentionally a thin adapter: `performWebLookup` keeps its signature, its
 * behaviour and its tests, and nothing that already calls it directly has to
 * change. This exists so the rest of the system can depend on an abstraction
 * rather than on a module-level function.
 */
export class OpenAiWebLookupProvider implements WebLookupProvider {
  lookup(query: string): Promise<WebLookupResult> {
    return performWebLookup(query)
  }
}
