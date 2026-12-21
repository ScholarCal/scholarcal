import { listAccessibleSharedCalendars, type SharedCalendarRole } from '@/lib/sharedCalendars/access'

/**
 * Agent-facing calendar directory (API-009).
 *
 * ScholarCal has one implicit Personal calendar (user_events.shared_calendar_id
 * IS NULL) plus any number of ScholarCal shared calendars the user owns or has
 * accepted membership in. External provider calendars (Google/Microsoft/CalDAV)
 * are replica destinations, not targets, so they are not listed here.
 *
 * Every query is filtered by the effective owner id: callers hold a
 * service-role client (API-001).
 */

export const PERSONAL_CALENDAR_ID = 'personal'

export type AgentCalendarView = {
  id: string
  name: string
  kind: 'personal' | 'shared'
  role: SharedCalendarRole
  writable: boolean
  is_default: boolean
  color: string | null
  description: string | null
}

export type CreateAgentCalendarInput = {
  name: string
  color?: string
  description?: string
  calendar_type?: 'personal' | 'collaborative' | 'work'
}

export type CreateAgentCalendarResult = { calendar: AgentCalendarView; created: boolean }

export class AgentCalendarError extends Error {
  constructor(readonly code: 'CALENDAR_LIST_FAILED' | 'CALENDAR_CREATE_FAILED', message: string) {
    super(message)
    this.name = 'AgentCalendarError'
  }
}

const DEFAULT_CALENDAR_COLOR = '#6366f1'

export function personalCalendarView(): AgentCalendarView {
  return {
    id: PERSONAL_CALENDAR_ID,
    name: 'Personal',
    kind: 'personal',
    role: 'owner',
    writable: true,
    is_default: true,
    color: null,
    description: null,
  }
}

function sharedCalendarView(row: { id: string; name: string; color: string | null; description: string | null }, role: SharedCalendarRole): AgentCalendarView {
  return {
    id: row.id,
    name: row.name,
    kind: 'shared',
    role,
    writable: role === 'owner' || role === 'editor',
    is_default: false,
    color: row.color ?? null,
    description: row.description ?? null,
  }
}

function normalizedName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

export class AgentCalendarDirectory {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private readonly db: any) {}

  async list(userId: string): Promise<AgentCalendarView[]> {
    let shared
    try {
      shared = await listAccessibleSharedCalendars(this.db, userId)
    } catch (error) {
      throw new AgentCalendarError('CALENDAR_LIST_FAILED', error instanceof Error ? error.message : 'Calendars could not be loaded')
    }
    return [
      personalCalendarView(),
      ...shared.map((calendar) => sharedCalendarView(calendar, calendar.role)),
    ]
  }

  /**
   * Idempotent by name among calendars the user OWNS (case/whitespace-insensitive):
   * asking twice for "Business" returns the first one instead of a duplicate.
   *
   * The session route uses the create_shared_calendar RPC, which keys off
   * auth.uid() and therefore cannot run under a service-role API-key client.
   * This performs the same two writes (calendar, then owner membership) and
   * deletes the calendar if the membership write fails, so a successful call
   * never leaves an ownerless calendar (SHR-001..002 invariant).
   */
  async create(userId: string, input: CreateAgentCalendarInput): Promise<CreateAgentCalendarResult> {
    const name = input.name.trim().replace(/\s+/g, ' ')
    const { data: owned, error: ownedError } = await this.db
      .from('shared_calendars')
      .select('id,name,color,description')
      .eq('owner_id', userId)
    if (ownedError) throw new AgentCalendarError('CALENDAR_CREATE_FAILED', ownedError.message)

    const existing = ((owned ?? []) as Array<{ id: string; name: string; color: string | null; description: string | null }>)
      .find((calendar) => normalizedName(calendar.name) === normalizedName(name))
    if (existing) return { calendar: sharedCalendarView(existing, 'owner'), created: false }

    const { data: calendar, error: insertError } = await this.db
      .from('shared_calendars')
      .insert({
        name,
        owner_id: userId,
        color: input.color ?? DEFAULT_CALENDAR_COLOR,
        description: input.description?.trim() || null,
        calendar_type: input.calendar_type ?? 'personal',
        default_member_visibility: false,
      })
      .select('id,name,color,description')
      .single()
    if (insertError || !calendar) {
      throw new AgentCalendarError('CALENDAR_CREATE_FAILED', insertError?.message ?? 'Calendar could not be created')
    }

    const { error: memberError } = await this.db
      .from('shared_calendar_members')
      .upsert({
        calendar_id: calendar.id,
        user_id: userId,
        role: 'owner',
        accepted_at: new Date().toISOString(),
        can_view_owner_calendar: true,
      }, { onConflict: 'calendar_id,user_id' })
    if (memberError) {
      await this.db.from('shared_calendars').delete().eq('id', calendar.id).eq('owner_id', userId)
      throw new AgentCalendarError('CALENDAR_CREATE_FAILED', memberError.message)
    }

    // Concurrent creates for the same owner/name can both pass the lookup
    // above (no owner/name unique key exists). Converge after the fact: the
    // oldest (created_at, id) calendar with this normalized name wins, and a
    // newer one created by this call is removed and the winner returned.
    const winner = await this.oldestOwnedNamed(userId, name)
    if (winner && winner.id !== calendar.id) {
      // Delete only the duplicate calendar; its membership cascades. If the
      // delete fails (e.g. an event already references it) keep the
      // membership intact and surface the error rather than orphaning it.
      const { error: cleanupError } = await this.db.from('shared_calendars').delete().eq('id', calendar.id).eq('owner_id', userId)
      if (cleanupError) {
        throw new AgentCalendarError('CALENDAR_CREATE_FAILED', cleanupError.message)
      }
      return { calendar: sharedCalendarView(winner, 'owner'), created: false }
    }

    // Best-effort audit; the audit_events event_type check only admits the
    // ledger verbs, so record this as a 'confirm' with the action in payload.
    await this.db.from('audit_events').insert({
      entity_type: 'shared_calendar',
      entity_id: calendar.id,
      event_type: 'confirm',
      actor_type: 'user',
      actor_id: userId,
      user_id: userId,
      payload: { action: 'calendar_created', name, source: 'api' },
    }).then(() => undefined, () => undefined)

    return { calendar: sharedCalendarView(calendar, 'owner'), created: true }
  }

  /** Oldest owned calendar with this normalized name, or null if the read fails. */
  private async oldestOwnedNamed(userId: string, name: string): Promise<OwnedCalendarRow | null> {
    try {
      const { data, error } = await this.db
        .from('shared_calendars')
        .select('id,name,color,description,created_at')
        .eq('owner_id', userId)
      if (error || !Array.isArray(data)) return null
      const target = normalizedName(name)
      const matches = (data as OwnedCalendarRow[])
        .filter((row) => normalizedName(row.name) === target)
        .sort((left, right) => {
          const byTime = Date.parse(left.created_at ?? '') - Date.parse(right.created_at ?? '')
          if (Number.isFinite(byTime) && byTime !== 0) return byTime
          return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
        })
      return matches[0] ?? null
    } catch {
      return null
    }
  }
}

type OwnedCalendarRow = { id: string; name: string; color: string | null; description: string | null; created_at?: string | null }
