import type { AnswerIntent, AnswerSource } from '../../scheduling/schema'
import type { WebLookupResult } from './WebLookupProvider'

/**
 * Turns a lookup result into an `answer` intent, carrying its provenance.
 *
 * The hosted search tool returns prose with inline markdown citations, e.g.
 *
 *   "…releases December 18, 2026 ([marvel.com](https://www.marvel.com/…))."
 *
 * Nothing downstream required those links to survive, so a searched fact and a
 * recalled one reached the user looking identical — and then one of them became
 * a calendar entry. This class exists to make that impossible to forget: it is
 * the single place that decides how a fact and its sources are worded.
 *
 * It knows nothing about calendars, events or scheduling on purpose. Composing
 * an answer and deciding what to do with one are different jobs.
 */
export class AnswerComposer {
  /** Inline markdown links: [label](https://…). */
  private static readonly MARKDOWN_LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g

  /** Bare URLs, for providers that cite without markdown. */
  private static readonly BARE_URL = /(?<![([])\bhttps?:\/\/[^\s<>()[\]"']+/g

  /**
   * Keeps a stray citation list from crowding out the answer itself. Five is
   * more than any single factual question has needed in practice.
   */
  private static readonly MAX_SOURCES = 5

  /**
   * Extracts citations without discarding the prose that contains them.
   *
   * The links stay inline in `text`. Stripping them would leave the reply less
   * useful than the raw lookup, and `sources` is for structured display, not a
   * replacement for how the answer reads.
   */
  extractSources(content: string): AnswerSource[] {
    const byUrl = new Map<string, AnswerSource>()

    for (const match of content.matchAll(AnswerComposer.MARKDOWN_LINK)) {
      const title = match[1].trim()
      const url = this.normalizeUrl(match[2])
      if (!title || !url || byUrl.has(url)) continue
      byUrl.set(url, { title, url })
    }

    for (const match of content.matchAll(AnswerComposer.BARE_URL)) {
      const url = this.normalizeUrl(match[0])
      if (!url || byUrl.has(url)) continue
      // With no label available, the host is the most honest title.
      byUrl.set(url, { title: this.hostOf(url) ?? url, url })
    }

    return [...byUrl.values()].slice(0, AnswerComposer.MAX_SOURCES)
  }

  /** Drops trailing sentence punctuation that markdown link syntax leaves behind. */
  private normalizeUrl(raw: string): string | null {
    const trimmed = raw.trim().replace(/[.,;:]+$/, '').replace(/\)+$/, '')
    try {
      return new URL(trimmed).toString()
    } catch {
      return null
    }
  }

  private hostOf(url: string): string | null {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return null
    }
  }

  /**
   * Composes the reply for a successful lookup.
   *
   * Returns null for a failed or empty lookup rather than inventing a fallback
   * sentence: the caller already has a failure path, and an `answer` with no
   * fact behind it is exactly the outcome this whole change is trying to avoid.
   */
  compose(result: WebLookupResult): AnswerIntent | null {
    if (!result.ok) return null
    const text = result.content.trim()
    if (!text) return null
    return { action: 'answer', text, sources: this.extractSources(text) }
  }

  /**
   * Forces a question turn to end in an answer.
   *
   * The user asked a question; nothing they own may change as a side effect of
   * answering it. The prompt says so, but a prompt is not a guarantee — a stray
   * `create` here would be committed without a confirmation step, putting an
   * event on the calendar that was never requested.
   *
   * Returns the answer that should replace the model's intent, or null to leave
   * it alone: null means either that it is already an answer, or that there is
   * no fact to fall back on and the caller's own failure path should run.
   */
  coerceToAnswer(input: {
    parsed: unknown
    assistantMessage: string
    lookup: WebLookupResult
  }): AnswerIntent | null {
    const action = (input.parsed as { action?: unknown } | null)?.action
    if (action === 'answer') return null

    // The model's prose is preferred — it addresses how the user actually
    // phrased things — with the raw lookup as the fallback.
    const text = input.assistantMessage.trim() || this.compose(input.lookup)?.text
    if (!text) return null

    const sources = input.lookup.ok ? this.extractSources(input.lookup.content) : []
    return { action: 'answer', text, sources }
  }

  /**
   * Renders an answer for a chat bubble that displays plain text.
   *
   * The chat has no markdown renderer, so a citation written as
   * `[marvel.com](https://…)` would reach the user as that literal string. The
   * link text is kept inline and the URLs are listed underneath, which keeps
   * the sentence readable while leaving the provenance checkable — dropping the
   * URLs to tidy the prose would defeat the point of citing at all.
   */
  render(intent: { text: string; sources: readonly AnswerSource[] }): string {
    const prose = intent.text
      .replace(AnswerComposer.MARKDOWN_LINK, '$1')
      .replace(/[ \t]+([.,;:)])/g, '$1')
      .trim()

    if (intent.sources.length === 0) return prose

    const listed = intent.sources.map((source) => `• ${source.title} — ${source.url}`)
    return `${prose}\n\nSources:\n${listed.join('\n')}`
  }
}
