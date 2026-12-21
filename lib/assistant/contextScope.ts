/**
 * Decides what an assistant may read when it is about to write to a calendar.
 *
 * Spec: MASTER_SPEC.md section 5.2, ACX-001..007.
 *
 * `AGT-011` constrains peer agents. It does not constrain the owner's own
 * assistant, which acts with the owner's authority and can read everything the
 * owner can. That is safe while it writes to the owner's private calendar and
 * unsafe the moment it writes somewhere other people can read: a private event's
 * title or attendees can reach an event a co-member opens.
 *
 * The rule implemented here is that the write target determines the read scope.
 * Whether the owner has a calendar toggled visible is a display preference and
 * is deliberately never consulted, because visibility is not authorization.
 *
 * Pure by design (ENG-008): the enqueue path and the write path both call it and
 * must reach the same verdict, and a scope decision that varied by caller would
 * be a disclosure bug rather than an inconsistency.
 */

export type CalendarKind = 'private' | 'shared'

export type CalendarContextInput = {
  readonly id: string
  readonly kind: CalendarKind
  /** Display preference only. Never consulted; see ACX-001. */
  readonly visibleToOwner?: boolean
  /** Every user who can read this calendar. Required for shared calendars. */
  readonly memberUserIds?: readonly string[]
}

export type AssistantContextScope = {
  readonly targetCalendarId: string
  readonly targetKind: CalendarKind
  /** Readable in full: titles, descriptions, locations, attendees. */
  readonly detailCalendarIds: string[]
  /** Contributes occupied intervals only, with no event content. */
  readonly busyOnlyCalendarIds: string[]
  /** Fields that must not cross into the write from a busy-only calendar. */
  readonly redactedFields: string[]
}

/**
 * Content that identifies what an event actually is. Anything here sourced from
 * a calendar the target's members cannot read must not influence the written
 * event (ACX-003): a private appointment may justify *when* something is
 * scheduled, never *what it says*.
 */
export const REDACTED_DETAIL_FIELDS: readonly string[] = [
  'title',
  'description',
  'location',
  'attendees',
  'attachments',
  'notes',
]

/**
 * Who can read a calendar. A private calendar is readable by its owner alone;
 * a shared calendar by its members. A shared calendar missing its member list is
 * treated as readable by nobody, so an incomplete record narrows access instead
 * of widening it.
 */
function audienceOf(calendar: CalendarContextInput, ownerUserId: string): ReadonlySet<string> {
  if (calendar.kind === 'private') return new Set([ownerUserId])
  return new Set(calendar.memberUserIds ?? [])
}

/**
 * True when every member of the target can already read `calendar`, which is the
 * only condition under which its detail can be used without disclosing anything
 * new. The target itself always qualifies.
 */
function everyTargetMemberCanRead(
  calendar: CalendarContextInput,
  targetAudience: ReadonlySet<string>,
  ownerUserId: string,
): boolean {
  const audience = audienceOf(calendar, ownerUserId)
  for (const member of targetAudience) {
    if (!audience.has(member)) return false
  }
  return true
}

export function resolveAssistantContextScope(input: {
  ownerUserId: string
  targetCalendarId: string
  calendars: readonly CalendarContextInput[]
  /**
   * Accepted so callers can pass it through, and deliberately unused. An editor
   * is not more entitled to other members' private detail than a viewer
   * (ACX-007).
   */
  viewerRole?: 'owner' | 'editor' | 'viewer'
}): AssistantContextScope {
  const { ownerUserId, targetCalendarId, calendars } = input
  const target = calendars.find((c) => c.id === targetCalendarId)

  // ACX-004: an unresolvable target fails closed. It resolves to the owner's
  // private context and never to a shared calendar, because guessing wrong in
  // that direction publishes something.
  if (!target) {
    return {
      targetCalendarId,
      targetKind: 'private',
      detailCalendarIds: calendars.filter((c) => c.kind === 'private').map((c) => c.id),
      busyOnlyCalendarIds: calendars.filter((c) => c.kind !== 'private').map((c) => c.id),
      redactedFields: [...REDACTED_DETAIL_FIELDS],
    }
  }

  // A private write is only ever read by the owner, so nothing the owner can
  // already see needs withholding.
  if (target.kind === 'private') {
    return {
      targetCalendarId: target.id,
      targetKind: 'private',
      detailCalendarIds: calendars.map((c) => c.id),
      busyOnlyCalendarIds: [],
      redactedFields: [],
    }
  }

  const targetAudience = audienceOf(target, ownerUserId)
  const detailCalendarIds: string[] = []
  const busyOnlyCalendarIds: string[] = []

  for (const calendar of calendars) {
    const readable = calendar.id === target.id
      || everyTargetMemberCanRead(calendar, targetAudience, ownerUserId)
    if (readable) detailCalendarIds.push(calendar.id)
    else busyOnlyCalendarIds.push(calendar.id)
  }

  return {
    targetCalendarId: target.id,
    targetKind: 'shared',
    detailCalendarIds,
    busyOnlyCalendarIds,
    redactedFields: [...REDACTED_DETAIL_FIELDS],
  }
}
