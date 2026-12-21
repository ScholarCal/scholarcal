import {
  buildChatCompletionModelParams,
  DEFAULT_CHAT_MODEL,
  readOpenAIErrorDiagnostic,
} from '@/lib/llm'
import {
  buildMeetingAnalysisMessages,
  meetingTranscriptCacheKey,
  sharedTranscriptPrefixEnabled,
  type MeetingTranscriptTask,
} from './transcriptPromptLayout'

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions'

/**
 * Shared OpenAI chat completion helper for meetings analysis.
 * Returns null if no API key is configured (callers fall back to regex).
 *
 * `transcriptTask` marks a transcript-analysis call (summary, recommendations,
 * action items): `systemPrompt` is then the task and `userContent` the
 * transcript, laid out with the transcript in a shared leading prefix so the
 * three calls hit OpenAI's prompt cache (PERF-012).
 */
export async function callOpenAI(
  systemPrompt: string,
  userContent: string,
  options: { signal?: AbortSignal; transcriptTask?: MeetingTranscriptTask } = {},
): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) {
    console.warn('[openai] OPENAI_API_KEY is not set — skipping LLM call')
    return null
  }

  const baseUrl = process.env.OPENAI_BASE_URL?.replace(/\/+$/, '')
  const url = baseUrl
    ? `${baseUrl}/chat/completions`
    : OPENAI_CHAT_URL
  const sharedPrefix = Boolean(options.transcriptTask) && sharedTranscriptPrefixEnabled()
  // prompt_cache_key only improves cache routing; send it to OpenAI itself,
  // never to a proxy that may reject unknown parameters.
  const cacheKey = sharedPrefix && !baseUrl ? meetingTranscriptCacheKey(userContent) : null

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        ...buildChatCompletionModelParams({
          model: DEFAULT_CHAT_MODEL,
          temperature: 0.1,
        }),
        messages: buildMeetingAnalysisMessages(systemPrompt, userContent, { sharedPrefix }),
        ...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
      }),
      // A caller's signal (e.g. a route deadline) cancels the request early.
      signal: options.signal ? AbortSignal.any([AbortSignal.timeout(75_000), options.signal]) : AbortSignal.timeout(75_000),
    })
  } catch (error) {
    const timedOut = error instanceof Error
      && (error.name === 'TimeoutError' || error.name === 'AbortError')
    console.error('[openai] Chat completion transport failed', {
      category: timedOut ? 'upstream_timeout' : 'upstream_transport_failed',
      model: DEFAULT_CHAT_MODEL,
    })
    return null
  }

  if (!res.ok) {
    const diagnostic = await readOpenAIErrorDiagnostic(res)
    console.error('[openai] Chat completion API returned non-2xx', {
      status: res.status,
      model: DEFAULT_CHAT_MODEL,
      requestId: diagnostic.requestId,
      upstreamType: diagnostic.type,
      upstreamCode: diagnostic.code,
      upstreamParam: diagnostic.param,
    })
    return null
  }

  const json = (await res.json().catch((err: unknown) => {
    console.error('[openai] Failed to parse chat completion response JSON', { error: err instanceof Error ? err.message : String(err) })
    return null
  })) as {
    choices?: { message?: { content?: string } }[]
  } | null

  return json?.choices?.[0]?.message?.content?.trim() ?? null
}
