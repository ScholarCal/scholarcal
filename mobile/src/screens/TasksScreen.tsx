import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, Check, Circle, Clock3, ListTodo, Plus, X } from 'lucide-react'
import type { CalendarEvent, Task } from '../types'
import { apiJson, postJson } from '../lib/api'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import { toDatetimeLocal } from '../lib/dates'
import { EventEditor } from '../components/EventEditor'
import { ModalSheet } from '../components/ModalSheet'
import { OfflineBanner } from '../components/OfflineBanner'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useMobileAuth } from '../AuthContext'

const UPCOMING_DAYS = 14

function ScheduleTaskSheet({ task, onClose, onChanged }: { task: Task; onClose: () => void; onChanged: () => Promise<void> }) {
  const now = new Date(); now.setMinutes(0, 0, 0); now.setHours(now.getHours() + 1)
  const later = new Date(now); later.setHours(later.getHours() + Math.max(1, task.estimated_hours ?? 1))
  const [start, setStart] = useState(toDatetimeLocal(now))
  const [end, setEnd] = useState(toDatetimeLocal(later))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const schedule = async () => {
    setBusy(true); setError(null)
    try {
      await postJson(`/api/tasks/${encodeURIComponent(task.id)}/schedule`, {
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        tentative: true,
        idempotency_key: `mobile-${crypto.randomUUID()}`,
      })
      await onChanged(); onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to schedule task.') }
    finally { setBusy(false) }
  }
  return <ModalSheet onClose={onClose}>
    <div className="section-heading"><div><p className="eyebrow">FOCUS BLOCK</p><h2>{task.title}</h2></div><button className="icon-button" aria-label="Close" onClick={onClose}><X /></button></div>
    <div className="form-stack"><label>Starts<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></label><label>Ends<input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></label></div>
    <p className="muted">This adds a tentative study block to your calendar.</p>{error ? <div className="notice error">{error}</div> : null}
    <button className="button primary full" disabled={busy} onClick={() => void schedule()}>{busy ? 'Scheduling…' : 'Schedule focus time'}</button>
  </ModalSheet>
}

export function TasksScreen({ targetId }: { targetId?: string }) {
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const cacheKey = scopedCacheKey(user?.id ?? 'anonymous', 'tasks')
  const cached = readCache<Task[]>(cacheKey)
  const [tasks, setTasks] = useState<Task[]>(cached?.data ?? [])
  const [cachedAt, setCachedAt] = useState<string | null>(cached?.savedAt ?? null)
  const [showCompleted, setShowCompleted] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDue, setNewDue] = useState('')
  const [showDue, setShowDue] = useState(false)
  const [creating, setCreating] = useState(false)
  const [scheduling, setScheduling] = useState<Task | null>(null)
  const [error, setError] = useState<string | null>(null)
  const upcomingCacheKey = scopedCacheKey(user?.id ?? 'anonymous', 'upcoming_events')
  const [upcoming, setUpcoming] = useState<CalendarEvent[]>(() => readCache<CalendarEvent[]>(upcomingCacheKey)?.data ?? [])
  const [openEvent, setOpenEvent] = useState<CalendarEvent | null>(null)

  const load = useCallback(async () => {
    if (!navigator.onLine) return
    try {
      const result = await apiJson<{ tasks: Task[] }>('/api/tasks?limit=200')
      setTasks(result.tasks); setCachedAt(writeCache(cacheKey, result.tasks).savedAt); setError(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load tasks.') }
  }, [cacheKey])
  const loadUpcoming = useCallback(async () => {
    if (!navigator.onLine) return
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0)
      const end = new Date(start); end.setDate(end.getDate() + UPCOMING_DAYS)
      const result = await apiJson<{ events: CalendarEvent[] }>(
        `/api/unified/events?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
      )
      const sorted = [...result.events].sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())
      setUpcoming(sorted)
      writeCache(upcomingCacheKey, sorted)
    } catch {
      // The tasks list is the primary surface here; a failed events fetch
      // keeps the cached upcoming list without surfacing a second error.
    }
  }, [upcomingCacheKey])

  useEffect(() => { void load(); void loadUpcoming() }, [load, loadUpcoming, online])
  useEffect(() => {
    if (!targetId) return
    document.getElementById(`task-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [targetId, tasks])

  const shown = useMemo(() => tasks.filter((task) => showCompleted
    ? task.status === 'completed'
    : task.status !== 'completed' && task.status !== 'canceled'), [tasks, showCompleted])

  const create = async () => {
    setCreating(true); setError(null)
    try {
      await postJson('/api/tasks', { title: newTitle.trim(), due_at: newDue ? new Date(newDue).toISOString() : null, priority: 'medium' })
      setNewTitle(''); setNewDue(''); await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create task.') }
    finally { setCreating(false) }
  }
  const complete = async (task: Task) => {
    try {
      await postJson(`/api/tasks/${encodeURIComponent(task.id)}/complete`, { idempotency_key: `mobile-${crypto.randomUUID()}` })
      await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to complete task.') }
  }

  return <div className="screen-content">
    {!online ? <OfflineBanner savedAt={cachedAt} /> : null}
    <header className="screen-header"><p className="eyebrow">TASKS</p><span className="header-stat">{tasks.filter((t) => t.status !== 'completed' && t.status !== 'canceled').length} open</span></header>
    <section className="quick-add card">
      <div className="quick-add-main">
        <input className="quick-add-title" aria-label="New task" placeholder="What needs doing?" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && newTitle.trim() && online) void create() }} />
        <button className="icon-button primary-icon" aria-label="Add task" disabled={!online || creating || !newTitle.trim()} onClick={() => void create()}><Plus /></button>
      </div>
      <div className="quick-add-due">
        <button type="button" className={`due-chip ${newDue ? 'set' : ''}`} aria-expanded={showDue} onClick={() => setShowDue((current) => !current)}>
          <Clock3 /> {newDue
            ? new Date(newDue).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
            : 'Due date'}
        </button>
        {showDue ? <input aria-label="Due date" type="datetime-local" value={newDue} onChange={(e) => setNewDue(e.target.value)} /> : null}
      </div>
    </section>
    <div className="view-switch"><button className={!showCompleted ? 'active' : ''} onClick={() => setShowCompleted(false)}>Open</button><button className={showCompleted ? 'active' : ''} onClick={() => setShowCompleted(true)}>Completed</button></div>
    {error ? <div className="notice error">{error}</div> : null}
    <div className="task-list">
      {shown.length === 0 ? <div className="empty-state"><ListTodo /><h3>{showCompleted ? 'Nothing completed yet' : 'All clear'}</h3><p>{showCompleted ? 'Finished tasks will appear here.' : 'Add a task when inspiration strikes.'}</p></div> : null}
      {shown.map((task) => <article id={`task-${task.id}`} key={task.id} className={`task-card ${targetId === task.id ? 'highlight' : ''}`}>
        <button aria-label={`Complete ${task.title}`} className="task-check" disabled={!online || task.status === 'completed'} onClick={() => void complete(task)}>{task.status === 'completed' ? <Check /> : <Circle />}</button>
        <div className="task-main"><strong>{task.title}</strong><div className="task-meta"><span className={`priority ${task.priority}`}>{task.priority}</span>{task.due_at ? <span><Clock3 /> {new Date(task.due_at).toLocaleString()}</span> : null}</div>{task.notes ? <p>{task.notes}</p> : null}</div>
        {task.status !== 'completed' ? <button className="button compact secondary" disabled={!online} onClick={() => setScheduling(task)}>Schedule</button> : null}
      </article>)}
    </div>
    {upcoming.length ? (
      <section className="upcoming-section">
        <h2 className="upcoming-title"><CalendarDays size={15} /> Coming up</h2>
        <div className="agenda">
          {upcoming.slice(0, 20).map((event) => (
            <button className="event-card" key={`${event.provider}-${event.id}`} onClick={() => setOpenEvent(event)} style={{ '--event-color': event.color || '#5c7cfa' } as React.CSSProperties}>
              <span className="event-bar" />
              <span className="event-time">
                {new Date(event.start_time).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                <em>{event.all_day ? 'All day' : new Date(event.start_time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</em>
              </span>
              <span className="event-main"><strong>{event.title}</strong><small>{event.course_name || event.location || event.provider}</small></span>
            </button>
          ))}
        </div>
      </section>
    ) : null}
    {scheduling ? <ScheduleTaskSheet task={scheduling} onClose={() => setScheduling(null)} onChanged={load} /> : null}
    {openEvent ? <EventEditor event={openEvent} online={online} onClose={() => setOpenEvent(null)} onChanged={loadUpcoming} /> : null}
  </div>
}
