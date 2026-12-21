'use client'

import { useEffect, useState } from 'react'
import type { InAppNotification } from '../../../lib/notifications/inApp'
import { reminderStartsAt } from '../../../supabase/functions/_shared/pushPresentation'
import styles from './EventCountdown.module.css'

export function EventCountdown({ title, starts, began = starts - 3600_000, kind = 'event' }: {
  title: string
  starts: number
  began?: number
  kind?: 'assignment' | 'task' | 'event'
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function tick() {
      clearTimeout(timer)
      if (document.hidden) return
      const current = Date.now()
      setNow(current)
      const remaining = starts - current
      if (remaining > 0) timer = setTimeout(tick, remaining % 1000 || 1000)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick) }
  }, [starts])

  const seconds = Math.max(0, Math.ceil((starts - now) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const digits = (value: number) => String(value).padStart(2, '0')
  const remaining = hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h`
    : `${hours ? hours + ':' + digits(minutes) : minutes}:${digits(seconds % 60)}`
  const date = new Date(starts)
  const clock = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day = date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return <span className={styles.card}>
    <span className={styles.kicker}><span aria-hidden="true">{kind === 'event' ? '🗓️' : '🎒'}</span>{{ assignment: 'Assignment', task: 'Task reminder', event: 'Event reminder' }[kind]}</span>
    <strong className={styles.title}>{title}</strong>
    <span className={styles.details}>
      <time className={styles.schedule} dateTime={date.toISOString()}>{day} · {clock}</time>
      {seconds > 0 && <span className={styles.clock} role="timer" aria-live="off">
        <span>{kind === 'event' ? 'Starts in' : 'Due in'}</span><b>{remaining}</b>
      </span>}
    </span>
    {seconds > 0 && now >= began && starts > began && <span className={styles.track} aria-hidden="true">
      <span style={{ width: `${100 * (now - began) / (starts - began)}%` }} />
    </span>}
  </span>
}

export function ReminderContent({ item }: { item: InAppNotification }) {
  const starts = reminderStartsAt(item.payload)
  if (starts === null) return <span className={styles.message}><strong>{item.title}</strong><span>{item.body}</span></span>
  const title = typeof item.payload?.title === 'string' ? item.payload.title : item.title
  return <EventCountdown title={title} starts={starts} began={Date.parse(item.scheduled_for)} />
}
