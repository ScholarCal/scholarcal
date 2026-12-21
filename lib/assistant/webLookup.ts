import { DEFAULT_WEB_LOOKUP_MODEL } from '../llm'

const DIRECT_OPENAI_BASE_URL = 'https://api.openai.com/v1'
const MAX_WEB_LOOKUP_RESULT_CHARS = 4000

type ResponsesApiShape = {
  output_text?: string
  output?: Array<{
    content?: Array<{
      type?: string
      text?: string
    }>
  }>
}

export type WebLookupResult =
  | { ok: true; content: string }
  | { ok: false; error: string }

function extractResponsesText(data: ResponsesApiShape): string | null {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim()
  }
  for (const item of data.output ?? []) {
    for (const piece of item.content ?? []) {
      if ((piece.type === 'output_text' || piece.type === 'text') && typeof piece.text === 'string' && piece.text.trim()) {
        return piece.text.trim()
      }
    }
  }
  return null
}

/**
 * Looks up a URL or open-ended query using OpenAI's hosted web_search_preview
 * tool — reuses the Responses API already wired into this codebase (see
 * lib/scheduleImport/parseScheduleSources.ts) instead of standing up a
 * separate search-provider integration. Callers feed the returned content
 * back into the normal chat-completion prompt so the model can act on it.
 */
export async function performWebLookup(query: string): Promise<WebLookupResult> {
  const key = process.env.OPENAI_API_KEY
  if (!key) return { ok: false, error: 'Web lookup is not configured.' }

  try {
    const res = await fetch(`${DIRECT_OPENAI_BASE_URL}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: DEFAULT_WEB_LOOKUP_MODEL,
        tools: [{ type: 'web_search_preview' }],
        input: query,
      }),
      signal: AbortSignal.timeout(20_000),
    })

    if (!res.ok) {
      return { ok: false, error: `Web lookup failed (${res.status}).` }
    }

    const data = await res.json() as ResponsesApiShape
    const text = extractResponsesText(data)
    if (!text) return { ok: false, error: 'Web lookup returned no result.' }

    return { ok: true, content: text.slice(0, MAX_WEB_LOOKUP_RESULT_CHARS) }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return { ok: false, error: timedOut ? 'Web lookup took too long.' : 'Web lookup failed.' }
  }
}
