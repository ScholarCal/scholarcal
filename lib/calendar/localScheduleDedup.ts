export type LocalScheduleRow = {
  user_id?: string
  title: string
  start_time: string
  end_time: string
  source?: string | null
  shared_calendar_id?: string | null
  all_day?: boolean | null
}

function scheduleCopyKey(row: LocalScheduleRow): string {
  const title = row.title.trim().toLowerCase().replace(/\s+/g, ' ')
  return [
    row.user_id ?? '',
    title,
    row.start_time,
    row.end_time,
    row.all_day ? 'all-day' : 'timed',
  ].join('|')
}

/**
 * Hide the private half of an imported schedule that exists on both Personal
 * and a shared calendar. Historical imports could create both copies instead
 * of moving the original rows. Shared-to-shared and same-calendar events stay
 * distinct because those may be deliberate calendar placements.
 */
export function dedupeScheduleUploadCalendarCopies<T extends LocalScheduleRow>(rows: readonly T[]): T[] {
  const keysWithSharedCopy = new Set<string>()

  for (const row of rows) {
    if (row.source === 'schedule_upload_ai' && row.shared_calendar_id) {
      keysWithSharedCopy.add(scheduleCopyKey(row))
    }
  }

  return rows.filter((row) => !(
    row.source === 'schedule_upload_ai'
    && !row.shared_calendar_id
    && keysWithSharedCopy.has(scheduleCopyKey(row))
  ))
}
