/** Date/time fields are in the browser's local timezone, like the calendar grid. */
export function localEventDate(at: Date): string {
  return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function localEventTime(at: Date): string {
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

function parseLocal(date: string, time: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    throw new Error('Enter a valid date and time.')
  }
  const [y, m, d] = date.split('-').map(Number)
  const [h, min] = time.split(':').map(Number)
  const result = new Date(y, m - 1, d, h, min)
  if (localEventDate(result) !== date || localEventTime(result) !== time) {
    throw new Error('This date or time does not exist. Choose another time.')
  }
  return result
}

export function eventEditRange(input: {
  date: string; time: string; endDate: string; endTime: string; allDay?: boolean
}): { start_time: string; end_time: string } {
  const start = parseLocal(input.date, input.allDay ? '00:00' : input.time)
  const end = parseLocal(input.endDate || input.date, input.allDay ? '00:00' : input.endTime)
  if (input.allDay) end.setDate(end.getDate() + 1)
  if (end <= start) throw new Error('End time must be after start time. For an overnight event, change the end date.')
  return { start_time: start.toISOString(), end_time: end.toISOString() }
}

/** Moving the start (including AM → PM) moves the end by the same amount. */
export function moveEventStart(input: {
  date: string; time: string; endDate: string; endTime: string
}, nextDate: string, nextTime: string): { endDate: string; endTime: string } | null {
  try {
    const range = eventEditRange(input)
    const duration = new Date(range.end_time).getTime() - new Date(range.start_time).getTime()
    const end = new Date(parseLocal(nextDate, nextTime).getTime() + duration)
    return { endDate: localEventDate(end), endTime: localEventTime(end) }
  } catch { return null }
}
