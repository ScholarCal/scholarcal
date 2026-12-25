export type SharedCalendarRole = 'owner' | 'editor' | 'viewer'

export type AccessibleSharedCalendar = {
  id: string
  name: string
  color: string | null
  description: string | null
  role: SharedCalendarRole
}

type SharedCalendarRow = {
  id: string
  name: string
  color: string | null
  description: string | null
}

type MembershipRow = {
  role: SharedCalendarRole
  accepted_at: string | null
  shared_calendars?: SharedCalendarRow | null
}

type AccessibleEventRow = {
  id: string
  user_id: string
  shared_calendar_id: string | null
  status?: string | null
  contract_id?: string | null
  start_time?: string
  end_time?: string
  all_day?: boolean
  version?: number
}

export async function listAccessibleSharedCalendars(db: any, userId: string): Promise<AccessibleSharedCalendar[]> {
  const { data: owned, error: ownedError } = await db
    .from('shared_calendars')
    .select('id,name,color,description')
    .eq('owner_id', userId)

  if (ownedError) {
    throw new Error(ownedError.message)
  }

  const { data: memberships, error: membershipsError } = await db
    .from('shared_calendar_members')
    .select('role,accepted_at,shared_calendars(id,name,color,description)')
    .eq('user_id', userId)
    .not('accepted_at', 'is', null)

  if (membershipsError) {
    throw new Error(membershipsError.message)
  }

  const byId = new Map<string, AccessibleSharedCalendar>()

  for (const row of (owned ?? []) as SharedCalendarRow[]) {
    byId.set(row.id, {
      id: row.id,
      name: row.name,
      color: row.color ?? null,
      description: row.description ?? null,
      role: 'owner',
    })
  }

  for (const membership of (memberships ?? []) as MembershipRow[]) {
    const calendar = membership.shared_calendars
    if (!calendar) continue

    byId.set(calendar.id, {
      id: calendar.id,
      name: calendar.name,
      color: calendar.color ?? null,
      description: calendar.description ?? null,
      role: membership.role,
    })
  }

  return Array.from(byId.values())
}

export async function getSharedCalendarAccess(db: any, userId: string, calendarId: string) {
  const calendars = await listAccessibleSharedCalendars(db, userId)
  return calendars.find((calendar) => calendar.id === calendarId) ?? null
}

export async function canWriteToSharedCalendar(db: any, userId: string, calendarId: string) {
  const access = await getSharedCalendarAccess(db, userId, calendarId)
  if (!access) {
    return { allowed: false, role: null as SharedCalendarRole | null }
  }

  return {
    allowed: access.role === 'owner' || access.role === 'editor',
    role: access.role,
  }
}

export async function getAccessibleEventForUser(db: any, userId: string, eventId: string) {
  const { data: event, error } = await db
    .from('user_events')
    .select('*')
    .eq('id', eventId)
    .maybeSingle()

  if (error) {
    throw new Error(error.message)
  }

  if (!event) {
    return {
      event: null,
      role: null as SharedCalendarRole | null,
      canRead: false,
      canWrite: false,
    }
  }

  const typedEvent = event as AccessibleEventRow

  if (!typedEvent.shared_calendar_id) {
    const ownsEvent = typedEvent.user_id === userId
    return {
      event: typedEvent,
      role: null as SharedCalendarRole | null,
      canRead: ownsEvent,
      canWrite: ownsEvent,
    }
  }

  const access = await getSharedCalendarAccess(db, userId, typedEvent.shared_calendar_id)
  if (!access) {
    return {
      event: null,
      role: null as SharedCalendarRole | null,
      canRead: false,
      canWrite: false,
    }
  }

  return {
    event: typedEvent,
    role: access.role,
    canRead: true,
    // Editing another owner's shared events cannot change when their agent runs.
    canWrite: (access.role === 'owner' || access.role === 'editor') && (!typedEvent.contract_id || typedEvent.user_id === userId),
  }
}
