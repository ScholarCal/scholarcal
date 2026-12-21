import { getSharedCalendarAccess, type SharedCalendarRole } from './access'

export const PERSONAL_CALENDAR_ID = 'personal'

export type WritableCalendarDestination = {
  kind: 'personal' | 'shared'
  id: string
  name: string
  sharedCalendarId: string | null
  role: SharedCalendarRole | null
}

export type WritableCalendarDestinationResult =
  | { ok: true; destination: WritableCalendarDestination }
  | {
      ok: false
      code: 'SHARED_CALENDAR_NOT_FOUND' | 'SHARED_CALENDAR_READ_ONLY'
      message: string
    }

/**
 * Resolve one ScholarCal write destination and enforce shared-calendar access.
 * Visibility is deliberately absent from this API: eye toggles are view state,
 * never an instruction about where new data should be written.
 */
export async function resolveWritableCalendarDestination(
  db: any,
  userId: string,
  targetCalendarId: string,
): Promise<WritableCalendarDestinationResult> {
  if (targetCalendarId === PERSONAL_CALENDAR_ID) {
    return {
      ok: true,
      destination: {
        kind: 'personal',
        id: PERSONAL_CALENDAR_ID,
        name: 'Personal',
        sharedCalendarId: null,
        role: null,
      },
    }
  }

  const access = await getSharedCalendarAccess(db, userId, targetCalendarId)
  if (!access) {
    return {
      ok: false,
      code: 'SHARED_CALENDAR_NOT_FOUND',
      message: 'You no longer have access to that calendar.',
    }
  }

  if (access.role === 'viewer') {
    return {
      ok: false,
      code: 'SHARED_CALENDAR_READ_ONLY',
      message: `You have view-only access to ${access.name}.`,
    }
  }

  return {
    ok: true,
    destination: {
      kind: 'shared',
      id: access.id,
      name: access.name,
      sharedCalendarId: access.id,
      role: access.role,
    },
  }
}
