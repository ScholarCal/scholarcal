import type { SupabaseClient } from '@supabase/supabase-js'
import {
  courseKeyFromTitle,
  derivedEventColor,
  isRenderableHex,
  stableColorForGroup,
} from './eventColors'

/**
 * Decides what colour an event is, in one place.
 *
 * Colour used to be settled independently in five branches of the unified events
 * route, and the branches disagreed: on a shared calendar the calendar's own
 * colour was applied *first*, ahead of the event's stored colour and ahead of any
 * per-course colour, so every event on a shared calendar came out identical no
 * matter who owned it or which class it was. This type exists so there is exactly
 * one precedence chain and it is testable without a database.
 *
 * The chain, highest first:
 *
 *   1. a colour a person deliberately set on the event
 *   2. a colour a person pinned to the course
 *   3. derived — the owner's hue family, shaded by course
 *   4. the shared calendar's colour, as a fallback rather than an override
 *   5. a stable colour hashed from whatever key the caller has left
 *
 * Building the context needs the database; resolving does not. Fetch once per
 * request, then call `resolve` per row.
 */

export type EventColorInput = {
  /** The member who created the event. Absent for provider-derived rows. */
  ownerId?: string | null
  /** Whatever the row stores; only honoured when it is a renderable hex. */
  storedColor?: string | null
  /** An explicit course key, when the source has one (Canvas context codes). */
  courseKey?: string | null
  /** Used to infer a course when the source has no code of its own. */
  title?: string | null
  sharedCalendarId?: string | null
  sharedCalendarColor?: string | null
  /** Last resort, hashed for a stable colour. */
  fallbackKey: string
}

export class EventColorContext {
  constructor(
    private readonly memberIdsByCalendarId: Map<string, string[]>,
    private readonly courseKeysByOwnerId: Map<string, string[]>,
    private readonly overridesByCourseKey: Map<string, string>,
    /**
     * Everyone whose events this request can return, used as a stand-in roster
     * when a calendar's own roster could not be read. Without it a failed RPC
     * drops straight to hashing, where two members have a one-in-eight chance of
     * landing on the same hue — exactly the thing being fixed.
     */
    private readonly fallbackRoster: readonly string[] = [],
  ) {}

  /** The course this event belongs to, or null when it is not coursework. */
  courseKeyFor(input: Pick<EventColorInput, 'courseKey' | 'title'>): string | null {
    const explicit = input.courseKey?.trim()
    if (explicit) return explicit
    return courseKeyFromTitle(input.title)
  }

  resolve(input: EventColorInput): string {
    // 1. Somebody chose this. Checked for renderability rather than trusted,
    // because the web views build translucency by appending an alpha suffix and
    // a 3- or 8-digit value silently renders as a different colour.
    if (isRenderableHex(input.storedColor)) return input.storedColor

    const courseKey = this.courseKeyFor(input)

    // 2. Somebody pinned this course.
    if (courseKey) {
      const pinned = this.overridesByCourseKey.get(courseKey)
      if (isRenderableHex(pinned)) return pinned
    }

    // 3. Derived. Only for events that belong to a person — a shared calendar
    // event (so members are distinguishable) or any course event (so classes
    // are). A plain personal event with no course keeps its per-title colour,
    // because collapsing a solo user's whole calendar onto one hue would be a
    // regression, not a fix.
    if (input.ownerId && (input.sharedCalendarId || courseKey)) {
      return derivedEventColor({
        userId: input.ownerId,
        courseKey,
        memberIds: input.sharedCalendarId
          ? this.memberIdsByCalendarId.get(input.sharedCalendarId) ?? this.fallbackRoster
          : undefined,
        courseKeys: this.courseKeysByOwnerId.get(input.ownerId),
      })
    }

    // 4. The calendar's colour, now a fallback.
    if (isRenderableHex(input.sharedCalendarColor)) return input.sharedCalendarColor

    // 5.
    return stableColorForGroup(input.fallbackKey)
  }
}

/** An empty context, for paths that have no database handle. */
export function emptyEventColorContext(): EventColorContext {
  return new EventColorContext(new Map(), new Map(), new Map())
}

/**
 * Gather everything `resolve` needs, in three small queries.
 *
 * Every lookup degrades to "absent" rather than throwing: a missing roster costs
 * a guaranteed-distinct hue and falls back to hashing, and a missing preferences
 * table (an environment that has not run the migration) costs the override
 * layer. Neither is worth failing a calendar load over.
 */
export async function buildEventColorContext(
  supabase: SupabaseClient,
  input: { viewerId: string; sharedCalendarIds: readonly string[]; ownerIds: readonly string[] },
): Promise<EventColorContext> {
  const [memberIdsByCalendarId, courseKeysByOwnerId, overridesByCourseKey] = await Promise.all([
    loadRosters(supabase, input.sharedCalendarIds),
    loadCourseKeys(supabase, input.ownerIds),
    loadOverrides(supabase, input.viewerId),
  ])
  return new EventColorContext(
    memberIdsByCalendarId,
    courseKeysByOwnerId,
    overridesByCourseKey,
    input.ownerIds,
  )
}

/**
 * Members per shared calendar.
 *
 * Through the RPC rather than selecting `shared_calendar_members` directly:
 * RLS shows a non-owner only their own membership row, so a plain select would
 * report a roster of one and hand every member the same hue.
 */
async function loadRosters(
  supabase: SupabaseClient,
  calendarIds: readonly string[],
): Promise<Map<string, string[]>> {
  const rosters = new Map<string, string[]>()
  await Promise.all(calendarIds.map(async (calendarId) => {
    try {
      const { data, error } = await (supabase as any)
        .rpc('get_shared_calendar_members', { p_calendar_id: calendarId })
      if (error || !Array.isArray(data)) return
      const memberIds = data
        .map((row: { user_id?: string | null }) => row.user_id)
        .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
      if (memberIds.length > 0) rosters.set(calendarId, memberIds)
    } catch {
      // Fall back to hashing this member's id.
    }
  }))
  return rosters
}

/** How many event rows we will read to reconstruct someone's course list. */
const COURSE_KEY_SCAN_LIMIT = 2000

/**
 * Each owner's full course list, so shades can be assigned by position.
 *
 * Deliberately *not* derived from the events in the requested window. The
 * calendar loads a month at a time, so a position taken from "the courses
 * visible right now" would renumber — and therefore recolour — every class as
 * soon as you paged to a month with a different mix.
 */
async function loadCourseKeys(
  supabase: SupabaseClient,
  ownerIds: readonly string[],
): Promise<Map<string, string[]>> {
  const byOwner = new Map<string, string[]>()
  if (ownerIds.length === 0) return byOwner

  try {
    const { data, error } = await (supabase as any)
      .from('user_events')
      .select('user_id, title')
      .in('user_id', ownerIds as string[])
      .eq('source', 'schedule_upload_ai')
      .limit(COURSE_KEY_SCAN_LIMIT)
    if (error || !Array.isArray(data)) return byOwner

    const seen = new Map<string, Set<string>>()
    const remember = (ownerId: string, courseKey: string) => {
      const keys = seen.get(ownerId) ?? new Set<string>()
      keys.add(courseKey)
      seen.set(ownerId, keys)
    }

    for (const row of data as Array<{ user_id?: string | null; title?: string | null }>) {
      const ownerId = row.user_id
      const courseKey = courseKeyFromTitle(row.title)
      if (ownerId && courseKey) remember(ownerId, courseKey)
    }

    // Provider courses live in `external_calendars`, which is already a list of
    // the user's courses rather than of their events — window-independent by
    // construction, so a Canvas class gets the same guaranteed-distinct shade
    // treatment as an uploaded one.
    await Promise.all(ownerIds.map(async (ownerId) => {
      try {
        const { data: calendars, error: calendarError } = await (supabase as any)
          .from('external_calendars')
          .select('external_id, context_code')
          .eq('user_id', ownerId)
        if (calendarError || !Array.isArray(calendars)) return
        for (const calendar of calendars as Array<{ external_id?: string | null; context_code?: string | null }>) {
          const courseKey = calendar.context_code?.trim()
            || (calendar.external_id?.startsWith('course_') ? calendar.external_id : null)
          if (courseKey) remember(ownerId, courseKey)
        }
      } catch {
        // Uploaded courses still get positions; provider ones fall back to hashing.
      }
    }))

    for (const [ownerId, keys] of seen) byOwner.set(ownerId, [...keys].sort())
  } catch {
    // Fall back to hashing the course key.
  }
  return byOwner
}

/**
 * The viewer's pinned course colours.
 *
 * Scoped to the viewer, not the event's owner: this is a display preference
 * about how *you* see a course, and RLS would not let one member read another's
 * preferences in any case.
 */
async function loadOverrides(
  supabase: SupabaseClient,
  viewerId: string,
): Promise<Map<string, string>> {
  const overrides = new Map<string, string>()
  try {
    const { data, error } = await (supabase as any)
      .from('course_color_preferences')
      .select('course_key, color')
      .eq('user_id', viewerId)
    if (error || !Array.isArray(data)) return overrides
    for (const row of data as Array<{ course_key?: string | null; color?: string | null }>) {
      if (row.course_key && isRenderableHex(row.color)) overrides.set(row.course_key, row.color)
    }
  } catch {
    // Environment has not run the migration yet; derived colours still apply.
  }
  return overrides
}
