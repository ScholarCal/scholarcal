/**
 * Finds the owner's open time for the assistant.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-015. The days nearest to now are
 * always covered. A day or period the owner names ("December 16", "next
 * month") gets its own section, so open time can be found as far ahead as the
 * owner asks and not only in the coming week.
 */

import { AgentSolver, solverWindows } from '@/lib/scheduling/agentSolver'
import { clipFreeWindows, findFreeWindows, localHourInstant, type FreeWindow } from '@/lib/scheduling/freeWindows'
import { NamedSpanResolver } from '../eventContext/namedSpans'
import type { BusySpanSource, FreeTimeRequest, FreeTimeSection } from './types'

const DAY_MS = 86_400_000

export type FreeTimeLimits = {
  /** Days from today that are always covered. */
  nearDays: number
  /** Open stretches listed for the near days. */
  nearWindows: number
  /** Longest named period that is read, in days. */
  namedDays: number
  /** Open stretches listed for one named day or period. */
  namedWindows: number
}

export const DEFAULT_FREE_TIME_LIMITS: FreeTimeLimits = { nearDays: 14, nearWindows: 30, namedDays: 31, namedWindows: 45 }

type Stretch = { label: string; startMs: number; endMs: number; maxWindows: number }

export class AssistantFreeTimeFinder {
  constructor(
    private readonly busy: BusySpanSource,
    private readonly resolver: NamedSpanResolver = new NamedSpanResolver(),
    private readonly limits: FreeTimeLimits = DEFAULT_FREE_TIME_LIMITS,
  ) {}

  async find(request: FreeTimeRequest): Promise<FreeTimeSection[]> {
    const run = new AgentSolver()
    const sections = await Promise.all(this.stretches(request).map((stretch) => this.section(stretch, request, run)))
    run.report()
    return sections
  }

  private stretches(request: FreeTimeRequest): Stretch[] {
    const nowMs = request.now.getTime()
    const nearEndMs = localHourInstant(request.now, request.timezone, this.limits.nearDays, 0)
    const stretches: Stretch[] = [{
      label: `Next ${this.limits.nearDays} days`, startMs: nowMs, endMs: nearEndMs, maxWindows: this.limits.nearWindows,
    }]
    for (const span of this.resolver.resolve(request.text, request.now, request.timezone)) {
      const startMs = Math.max(Date.parse(span.startIso), nowMs)
      const endMs = Math.min(Date.parse(span.endIso), startMs + this.limits.namedDays * DAY_MS)
      // Already gone, or already inside the near days.
      if (endMs <= nowMs || endMs <= nearEndMs) continue
      const underWay = startMs > Date.parse(span.startIso)
      stretches.push({
        label: underWay ? `${span.label}, from now on` : span.label,
        startMs,
        endMs,
        maxWindows: this.limits.namedWindows,
      })
    }
    return stretches
  }

  private async section(stretch: Stretch, request: FreeTimeRequest, run: AgentSolver): Promise<FreeTimeSection> {
    const { hours, timezone } = request
    // Working hours can run past midnight, so the busy read reaches a day
    // further than the stretch and the windows are clipped back to it.
    const busy = await this.busy.busyBetween(
      new Date(stretch.startMs - DAY_MS).toISOString(),
      new Date(stretch.endMs + DAY_MS).toISOString(),
    )
    const start = new Date(stretch.startMs)
    const options = {
      timezone,
      now: start,
      daysAhead: Math.max(1, Math.ceil((stretch.endMs - localHourInstant(start, timezone, 0, 0)) / DAY_MS)),
      dayStartHour: hours.dayStartHour,
      dayEndHour: hours.dayEndHour,
      bufferMinutes: hours.bufferMinutes,
      maxWindows: stretch.maxWindows,
    }
    const found = run.choose(() => findFreeWindows(busy, options), check => solverWindows(busy, options, check))
    return {
      label: stretch.label,
      windows: clipFreeWindows(found, { start, end: new Date(stretch.endMs) }, timezone),
      complete: found.length < stretch.maxWindows,
    }
  }
}

/** Every open stretch once, earliest first, for code that only needs the times. */
export function allFreeWindows(sections: readonly FreeTimeSection[]): FreeWindow[] {
  const byStart = new Map<string, FreeWindow>()
  for (const window of sections.flatMap((section) => section.windows)) {
    const known = byStart.get(window.start)
    if (!known || known.minutes < window.minutes) byStart.set(window.start, window)
  }
  return [...byStart.values()].sort((left, right) => left.start.localeCompare(right.start))
}
