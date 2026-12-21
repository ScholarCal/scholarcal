/**
 * CMP-014: the calendars the desktop companion reminds about and shows. The
 * user unticks calendars; the unticked ones are stored per user in
 * user_settings.companion_hidden_calendar_ids (NULL = show all). Storing the
 * hidden set means calendars connected later, and events whose calendar row is
 * missing, still show by default.
 *
 * Keys: 'scholarcal', 'shared:<shared_calendars.id>', and for connected
 * calendars 'external:<provider>:<external_calendars.external_id>' (events
 * carry the provider's calendar id, not the row uuid).
 */

export type CompanionCalendar = { id: string; name: string; kind: 'scholarcal' | 'shared' | 'external'; provider?: string | null; color?: string | null }

const SHARED = /^shared:[0-9a-f-]{36}$/i
const EXTERNAL = /^external:[a-z_]{1,20}:[^\u0000-\u001f]{1,300}$/
export const MAX_HIDDEN = 200

// The key of an event (its connected calendar, shared calendar, or ScholarCal)
// and the hidden check live with the edge function's Live Activity code
// (NTF-017), so reminders-dispatch applies the same selection.
import { calendarSelected, companionCalendarKey, externalCalendarKey } from '../../supabase/functions/_shared/liveActivity'
export { calendarSelected, companionCalendarKey, externalCalendarKey }

/** Valid, de-duplicated keys (an empty list is stored as null), or undefined when invalid. */
export function normalizeHidden(input: unknown): string[] | null | undefined {
  if (input === null) return null
  if (!Array.isArray(input) || input.length > MAX_HIDDEN) return undefined
  const keys = input.filter((value): value is string => typeof value === 'string' &&
    (value === 'scholarcal' || SHARED.test(value) || EXTERNAL.test(value)))
    .map((value) => (SHARED.test(value) ? value.toLowerCase() : value))
  if (keys.length !== input.length) return undefined
  return keys.length ? [...new Set(keys)] : null
}

/** Reads the hidden calendars; a missing column (migration not applied yet) reads as "show all". */
export async function readHiddenCalendars(db: any, userId: string): Promise<string[] | null> {
  try {
    const { data, error } = await db.from('user_settings').select('companion_hidden_calendar_ids').eq('user_id', userId).maybeSingle()
    if (error || !data) return null
    return Array.isArray(data.companion_hidden_calendar_ids) && data.companion_hidden_calendar_ids.length ? data.companion_hidden_calendar_ids : null
  } catch {
    return null
  }
}

/** Every calendar the user can pick: ScholarCal, shared calendars they own or joined, and connected calendars. */
export async function listCompanionCalendars(db: any, userId: string): Promise<CompanionCalendar[]> {
  const [owned, joined, external, integrations] = await Promise.all([
    db.from('shared_calendars').select('id,name,color').eq('owner_id', userId),
    db.from('shared_calendar_members').select('calendar_id, accepted_at, shared_calendars(id,name,color)').eq('user_id', userId),
    db.from('external_calendars').select('id,external_id,name,color,context_code,sync_enabled,connection_id').eq('user_id', userId),
    db.from('calendar_integrations').select('id,provider').eq('user_id', userId),
  ])
  const providers = new Map<string, string>((integrations.data ?? []).map((row: { id: string; provider: string }) => [row.id, row.provider]))
  const calendars: CompanionCalendar[] = [{ id: 'scholarcal', name: 'ScholarCal', kind: 'scholarcal' }]
  const seen = new Set<string>()
  for (const row of owned.data ?? []) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    calendars.push({ id: 'shared:' + row.id, name: row.name || 'Shared calendar', kind: 'shared', color: row.color ?? null })
  }
  for (const row of joined.data ?? []) {
    const calendar = Array.isArray(row.shared_calendars) ? row.shared_calendars[0] : row.shared_calendars
    if (!row.accepted_at || !calendar || seen.has(calendar.id)) continue
    seen.add(calendar.id)
    calendars.push({ id: 'shared:' + calendar.id, name: calendar.name || 'Shared calendar', kind: 'shared', color: calendar.color ?? null })
  }
  for (const row of external.data ?? []) {
    if (row.sync_enabled === false || !row.external_id) continue
    const provider = providers.get(row.connection_id) ?? null
    const id = externalCalendarKey(provider, row.external_id)
    if (seen.has(id)) continue
    seen.add(id)
    calendars.push({ id, name: row.name || row.context_code || 'Calendar', kind: 'external', provider, color: row.color ?? null })
  }
  return calendars
}
