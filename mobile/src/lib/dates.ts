import type { CalendarView } from '../types'

export function startOfView(anchor: Date, view: CalendarView) {
  const start = new Date(anchor)
  start.setHours(0, 0, 0, 0)
  if (view === 'month') {
    start.setDate(1)
    start.setMonth(start.getMonth() - 1)
  } else if (view === 'week') {
    start.setDate(start.getDate() - start.getDay())
  }
  return start
}

export function endOfView(anchor: Date, view: CalendarView) {
  const end = startOfView(anchor, view)
  if (view === 'month') end.setMonth(end.getMonth() + 3)
  else if (view === 'week') end.setDate(end.getDate() + 7)
  else end.setDate(end.getDate() + 1)
  end.setMilliseconds(-1)
  return end
}

export function moveAnchor(anchor: Date, view: CalendarView, direction: -1 | 1) {
  const next = new Date(anchor)
  if (view === 'month') next.setMonth(next.getMonth() + direction)
  else next.setDate(next.getDate() + direction * (view === 'week' ? 7 : 1))
  return next
}

export function viewTitle(anchor: Date, view: CalendarView) {
  if (view === 'month') return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  if (view === 'day') return anchor.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
  const end = new Date(anchor)
  end.setDate(end.getDate() + 6)
  return `${anchor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

export function toDatetimeLocal(value: Date) {
  const offset = value.getTimezoneOffset() * 60_000
  return new Date(value.getTime() - offset).toISOString().slice(0, 16)
}
