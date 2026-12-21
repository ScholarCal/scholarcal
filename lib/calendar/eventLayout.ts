/**
 * Pure functions for computing calendar event positions.
 *
 * Used by WeekView and DayView to render absolutely-positioned event blocks
 * that span their true duration and pack side-by-side when overlapping.
 */

export interface LayoutEvent {
  id: string
  start: Date
  end: Date
  /** All-day items never take a clock position; they render in the banner strip. */
  allDay?: boolean
}

export interface EventPosition {
  id: string
  /** px from top of the day column */
  top: number
  /** px height */
  height: number
  /** 0–1 fraction — left offset within the day column */
  left: number
  /** 0–1 fraction — width within the day column */
  width: number
  /** Stacking order: later-starting events sit above the ones they overlap. */
  zIndex: number
  /** True when this block is drawn over an earlier overlapping event (gets a border and shadow). */
  layered: boolean
}

const MIN_HEIGHT_PX = 18
/** Each cascade level shifts a block this fraction of the day column to the right. */
export const CASCADE_INDENT_FRACTION = 0.16
/** A cascaded block is never narrower than this, so its title stays readable. */
const MIN_CASCADE_WIDTH_FRACTION = 0.45
/**
 * Events starting less than this apart would hide each other's titles if one
 * were layered over the other, so they share the width side by side instead.
 */
export const SIDE_BY_SIDE_START_MS = 30 * 60 * 1000
/** Side-by-side blocks overlap rather than shrink below this width. */
const MIN_SIDE_BY_SIDE_WIDTH_FRACTION = 0.2
/** Base z-index of event blocks; stays below the now line (z-20) for up to 9 layers. */
const BASE_Z_INDEX = 10
const MAX_Z_STEPS = 9

type Cluster = { level: number; start: number; members: LayoutEvent[] }

/**
 * Compute absolute positions for a set of events within a single day column.
 *
 * Overlapping events cascade like Apple and Google Calendar: an event that
 * starts while another is running is shifted one level to the right and drawn
 * over it, reaching the right edge, so neither is squeezed into a thin column
 * and both stay readable and clickable (the earlier one through its title and
 * its uncovered left strip). Events starting within SIDE_BY_SIDE_START_MS of
 * each other would cover each other's titles, so they split the width side by
 * side at their level instead. Back-to-back events (one ends exactly when the
 * next starts) do not overlap. All-day events are left out.
 *
 * @param events — events to lay out (should be filtered to one day already)
 * @param hourHeight — pixel height of one hour (e.g. 64)
 * @param dayStart — hour at which the grid starts (default 0)
 * @returns array of EventPosition objects
 */
export function computeEventPositions(
  events: LayoutEvent[],
  hourHeight: number,
  dayStart = 0,
): EventPosition[] {
  const timed = events.filter((ev) => !ev.allDay)
  if (timed.length === 0) return []

  // Sort by start time, then by end time descending (longer events first)
  const sorted = [...timed].sort((a, b) => {
    const diff = a.start.getTime() - b.start.getTime()
    if (diff !== 0) return diff
    const byEnd = b.end.getTime() - a.end.getTime()
    if (byEnd !== 0) return byEnd
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  // Build overlap groups — a group is a maximal set of events where each
  // overlaps at least one other in the group (connected component via time overlap).
  const groups: LayoutEvent[][] = []
  let currentGroupEnd = -Infinity

  let currentGroup: LayoutEvent[] = []
  for (const ev of sorted) {
    const evStartMs = ev.start.getTime()
    if (evStartMs >= currentGroupEnd && currentGroup.length > 0) {
      groups.push(currentGroup)
      currentGroup = []
    }
    currentGroup.push(ev)
    const evEndMs = ev.end.getTime()
    if (evEndMs > currentGroupEnd) currentGroupEnd = evEndMs
  }
  if (currentGroup.length > 0) groups.push(currentGroup)

  const positions: EventPosition[] = []

  for (const group of groups) {
    // 1. Clusters (events that start close together and overlap) and their
    //    cascade level: one more than the deepest event still running.
    const clusters: Cluster[] = []
    const levelOf = new Map<string, number>()
    for (const ev of group) {
      const evStart = ev.start.getTime()
      const last = clusters[clusters.length - 1]
      // Join the latest cluster when this event starts within the threshold of
      // any member still running: layering it on top would hide that member's
      // title (clusters are in start order, so earlier clusters started at
      // least the threshold before any still-running member of this one).
      if (
        last
        && last.members.some((member) => member.end.getTime() > evStart && evStart - member.start.getTime() < SIDE_BY_SIDE_START_MS)
      ) {
        last.members.push(ev)
        levelOf.set(ev.id, last.level)
        continue
      }
      let level = 0
      for (const placed of group) {
        if (placed === ev) break
        if (placed.end.getTime() > evStart) level = Math.max(level, (levelOf.get(placed.id) ?? 0) + 1)
      }
      clusters.push({ level, start: evStart, members: [ev] })
      levelOf.set(ev.id, level)
    }

    // 2. Geometry: deeper levels shift right; a cluster shares what is left.
    const maxLevel = Math.max(...clusters.map((cluster) => cluster.level))
    const indent = maxLevel > 0
      ? Math.min(CASCADE_INDENT_FRACTION, (1 - MIN_CASCADE_WIDTH_FRACTION) / maxLevel)
      : 0
    let order = 0
    for (const cluster of clusters) {
      const base = cluster.level * indent
      const span = 1 - base
      const count = cluster.members.length
      const evenWidth = span / count
      const width = count > 1 ? Math.max(evenWidth, Math.min(span, MIN_SIDE_BY_SIDE_WIDTH_FRACTION)) : span
      const step = count > 1 ? (span - width) / (count - 1) : 0
      cluster.members.forEach((ev, index) => {
        const startMinutes = (ev.start.getHours() - dayStart) * 60 + ev.start.getMinutes()
        const endMinutes = (ev.end.getHours() - dayStart) * 60 + ev.end.getMinutes()
        // Handle events ending at midnight (next day) or multi-day clamp
        const durationMinutes = Math.max(endMinutes - startMinutes, 0)
        const left = base + index * step
        positions.push({
          id: ev.id,
          top: (startMinutes / 60) * hourHeight,
          height: Math.max((durationMinutes / 60) * hourHeight, MIN_HEIGHT_PX),
          left,
          // Clamp width so event doesn't exceed day column boundary
          width: Math.min(width, 1 - left),
          zIndex: BASE_Z_INDEX + Math.min(order, MAX_Z_STEPS),
          layered: cluster.level > 0 || (count > 1 && step < width && index > 0),
        })
        order += 1
      })
    }
  }

  // Stack zero-duration events vertically when they share the same start time.
  // Without this, they all compute the same `top` and render on top of each other.
  const zeroDurByStart = new Map<number, EventPosition[]>()
  const sortedById = new Map(sorted.map(e => [e.id, e]))
  for (const pos of positions) {
    const ev = sortedById.get(pos.id)!
    if (ev.start.getTime() === ev.end.getTime()) {
      const key = ev.start.getTime()
      if (!zeroDurByStart.has(key)) zeroDurByStart.set(key, [])
      zeroDurByStart.get(key)!.push(pos)
    }
  }
  for (const group of zeroDurByStart.values()) {
    if (group.length <= 1) continue
    const baseTop = group[0].top
    for (let i = 0; i < group.length; i++) {
      group[i].top = baseTop + i * MIN_HEIGHT_PX
      group[i].left = 0
      group[i].width = 1
    }
  }

  return positions
}

/**
 * Inline style for an event block's stacking: its z-order, an opaque fill (the
 * tint over the page background, so a layered block hides the text under it
 * instead of mixing with it), and a background-coloured outline plus shadow
 * that separates a layered block from the one beneath.
 */
export function eventBlockStackStyle(
  pos: Pick<EventPosition, 'zIndex' | 'layered'>,
  tint: string,
): { zIndex: number; backgroundColor: string; backgroundImage: string; boxShadow?: string } {
  return {
    zIndex: pos.zIndex,
    backgroundColor: 'hsl(var(--background))',
    backgroundImage: `linear-gradient(${tint}, ${tint})`,
    ...(pos.layered ? { boxShadow: '0 0 0 1px hsl(var(--background)), 0 2px 6px rgba(0, 0, 0, 0.18)' } : {}),
  }
}

/**
 * Extract the minutes-since-midnight for a Date.
 */
export function minutesSinceMidnight(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

/**
 * Clamp an event's start/end to a single day boundary.
 * Useful for multi-day events that should only show within the rendered day.
 */
export function clampToDay(
  start: Date,
  end: Date,
  dayDate: Date,
): { clampedStart: Date; clampedEnd: Date } {
  const dayStart = new Date(dayDate)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayDate)
  dayEnd.setHours(23, 59, 59, 999)

  return {
    clampedStart: start < dayStart ? dayStart : start,
    clampedEnd: end > dayEnd ? dayEnd : end,
  }
}
