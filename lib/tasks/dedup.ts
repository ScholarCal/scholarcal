/**
 * Cross-path task deduplication.
 *
 * The same Canvas assignment can arrive via the ICS subscription (source_type
 * 'calendar_event') AND the Canvas API sync (source_type 'canvas_assignment')
 * with different source_refs — the per-source upsert key can't catch that.
 * Instead, creation paths check for an existing ACTIVE task with the same
 * normalized title due on the same UTC day before inserting.
 */

const ACTIVE_STATUSES = new Set(['inbox', 'ready', 'scheduled', 'in_progress'])

/** Mirror of normalizeComparableTitle in the unified events route. */
export function normalizeTaskTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export type TaskDedupCandidate = {
  id: string
  title: string
  due_at: string | null
  status?: string | null
}

function utcDay(iso: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10)
}

export function findDuplicateActiveTask<T extends TaskDedupCandidate>(
  candidates: T[],
  target: { title: string; dueAt: string | null },
): T | null {
  if (!target.dueAt) return null
  const targetDay = utcDay(target.dueAt)
  if (!targetDay) return null
  const targetTitle = normalizeTaskTitle(target.title)
  if (!targetTitle) return null

  for (const candidate of candidates) {
    if (!ACTIVE_STATUSES.has((candidate.status ?? '').toLowerCase())) continue
    if (!candidate.due_at || utcDay(candidate.due_at) !== targetDay) continue
    if (normalizeTaskTitle(candidate.title) === targetTitle) return candidate
  }
  return null
}
