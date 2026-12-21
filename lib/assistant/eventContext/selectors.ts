/**
 * The reasons an event is shown to the Ask ScholarCal assistant, and the
 * gatherer that combines them.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-005 and AST-013.
 */

import { NamedSpanResolver } from './namedSpans'
import { DistinctiveTitleTerms, titleMatches, type TitleTermExtractor } from './titleTerms'
import type {
  AssistantEventReader,
  AssistantEventRow,
  EventContextRequest,
  EventSelection,
  EventSelector,
  EventSpan,
  SpanCoverage,
} from './types'

const DAY_MS = 86_400_000

/** AST-005: the events nearest to now. */
export class NearbyEventSelector implements EventSelector {
  constructor(private readonly reader: AssistantEventReader) {}

  async select(request: EventContextRequest): Promise<EventSelection> {
    return { events: await this.reader.nearby(request.now), coverage: [] }
  }
}

/** AST-013: every event on a day or period the owner named. */
export class NamedSpanEventSelector implements EventSelector {
  constructor(
    private readonly reader: AssistantEventReader,
    private readonly resolver: NamedSpanResolver = new NamedSpanResolver(),
  ) {}

  async select(request: EventContextRequest): Promise<EventSelection> {
    const spans = this.resolver.resolve(request.text, request.now, request.timezone)
    const loaded: Array<{ events: AssistantEventRow[]; coverage: SpanCoverage }> = []
    // A long list of named dates must not fan out into unbounded provider requests.
    for (let i = 0; i < spans.length; i += 4) {
      loaded.push(...await Promise.all(spans.slice(i, i + 4).map(span => this.load(span))))
    }
    return {
      events: loaded.flatMap((entry) => entry.events),
      coverage: loaded.map((entry) => entry.coverage),
    }
  }

  private async load(span: EventSpan): Promise<{ events: AssistantEventRow[]; coverage: SpanCoverage }> {
    const events = await this.reader.overlapping(span, Infinity)
    return { events, coverage: { span, complete: true, count: events.length } }
  }
}

export type TitleMatchOptions = {
  /** How many matching rows are read before ranking. */
  readLimit: number
  /** How many are kept after ranking. */
  keep: number
  pastDays: number
  futureDays: number
}

const DEFAULT_TITLE_MATCH_OPTIONS: TitleMatchOptions = { readLimit: 120, keep: 25, pastDays: 14, futureDays: 366 }

/** AST-013: events whose title carries a word from the owner's message. */
export class TitleMatchEventSelector implements EventSelector {
  private readonly options: TitleMatchOptions

  constructor(
    private readonly reader: AssistantEventReader,
    private readonly terms: TitleTermExtractor = new DistinctiveTitleTerms(),
    options: Partial<TitleMatchOptions> = {},
  ) {
    this.options = { ...DEFAULT_TITLE_MATCH_OPTIONS, ...options }
  }

  async select(request: EventContextRequest): Promise<EventSelection> {
    const terms = this.terms.extract(request.text)
    if (terms.length === 0) return { events: [], coverage: [] }
    const nowMs = request.now.getTime()
    const rows = await this.reader.titled(
      terms.map((term) => term.pattern),
      {
        startIso: new Date(nowMs - this.options.pastDays * DAY_MS).toISOString(),
        endIso: new Date(nowMs + this.options.futureDays * DAY_MS).toISOString(),
      },
      this.options.readLimit,
    )
    const score = (row: AssistantEventRow) => terms
      .filter((term) => titleMatches(row.title, term.pattern))
      .reduce((sum, term) => sum + term.weight, 0)
    // The title that matches the most of what the owner said comes first, so
    // "cop3410c exam" keeps the exam ahead of every other COP3410C entry.
    const ranked = rows
      .map((row) => ({ row, score: score(row) }))
      .sort((left, right) => right.score - left.score || left.row.start_time.localeCompare(right.row.start_time))
      .slice(0, this.options.keep)
    return { events: ranked.map((entry) => entry.row), coverage: [] }
  }
}

/**
 * Runs every selector and returns one chronological list with no repeats. A
 * selector that fails is skipped: the assistant then sees fewer events, which
 * is better than no reply.
 */
export class AssistantEventGatherer {
  constructor(private readonly selectors: readonly EventSelector[]) {}

  async gather(request: EventContextRequest): Promise<EventSelection> {
    const selections = await Promise.all(this.selectors.map((selector) => selector
      .select(request)
      .catch((): EventSelection => ({ events: [], coverage: [] }))))
    const byId = new Map<string, AssistantEventRow>()
    for (const event of selections.flatMap((selection) => selection.events)) {
      if (!byId.has(event.id)) byId.set(event.id, event)
    }
    return {
      events: [...byId.values()].sort((left, right) => left.start_time.localeCompare(right.start_time)),
      coverage: selections.flatMap((selection) => selection.coverage),
    }
  }
}

/** The selectors the Ask ScholarCal route uses. */
export function createAssistantEventGatherer(reader: AssistantEventReader): AssistantEventGatherer {
  return new AssistantEventGatherer([
    new NearbyEventSelector(reader),
    new NamedSpanEventSelector(reader),
    new TitleMatchEventSelector(reader),
  ])
}
