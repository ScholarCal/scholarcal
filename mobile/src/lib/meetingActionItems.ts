/**
 * Reading a meeting's action items.
 *
 * The phone rendered the heading and then nothing under it. `meeting_action_items`
 * stores `task` and `deliverable`; the mobile client asked for `description`
 * and `title`, neither of which exists on that table, so every row resolved to
 * an empty string and was skipped — while the section itself still drew,
 * because it was gated on `action_items.length` rather than on there being
 * anything to show. The web client has always read `task` correctly, which is
 * why this only ever looked broken on a phone.
 *
 * Guarding on rendered content rather than row count is the part worth keeping:
 * a row that cannot be described should take the section down with it rather
 * than leave a heading over nothing.
 */

/** A row of `meeting_action_items`, as `/api/meetings/[meetingId]` returns it. */
export type MeetingActionItem = {
  id?: string | null
  task?: string | null
  deliverable?: string | null
  owner_name?: string | null
  due_at?: string | null
  status?: string | null
}

/** The line itself. Empty when the row says nothing worth showing. */
export function actionItemText(item: MeetingActionItem): string {
  // `deliverable` is the fallback rather than an addition: it describes the
  // same commitment, and showing both makes every item read twice.
  return (item.task ?? '').trim() || (item.deliverable ?? '').trim()
}

/**
 * The quieter second line: who owns it and when it is due.
 *
 * Both are usually absent — the extractor fills them only when the meeting
 * actually said so — so this returns null rather than a string of separators
 * around nothing.
 */
export function actionItemDetail(
  item: MeetingActionItem,
  formatDate: (iso: string) => string = defaultDueLabel,
): string | null {
  const parts: string[] = []
  const owner = (item.owner_name ?? '').trim()
  if (owner) parts.push(owner)
  const due = (item.due_at ?? '').trim()
  if (due) {
    const label = formatDate(due)
    if (label) parts.push(`due ${label}`)
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

function defaultDueLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** Whether it has already been done, so it can be shown as such. */
export function isActionItemDone(item: MeetingActionItem): boolean {
  const status = (item.status ?? '').trim().toLowerCase()
  return status === 'done' || status === 'completed'
}

/**
 * Only the items that will actually render.
 *
 * The component asks this for both the list and for whether to draw the
 * heading at all, so the two can never disagree — which is exactly how an
 * empty "Action items" section appeared in the first place.
 */
export function visibleActionItems(
  items: readonly MeetingActionItem[] | null | undefined,
): MeetingActionItem[] {
  if (!Array.isArray(items)) return []
  return items.filter((item) => actionItemText(item).length > 0)
}
