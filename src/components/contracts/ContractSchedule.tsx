import React, { useEffect, useState } from 'react'

export type ScheduleOptions = {
  calendars: Array<{ id: string; name: string; starts_at: string | null }>
  duration_minutes: number
}
type Schedule = { calendar_id: string; starts_at: string }

export function local(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function scheduleChoice(calendar: string, start: string, minutes: number, deadline: string | null) {
  const time = new Date(start)
  if (!calendar || !Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) return null
  if (deadline && time.getTime() + minutes * 60000 > Date.parse(deadline)) return null
  return { calendar_id: calendar, starts_at: time.toISOString() }
}

async function loadWeb(path: string): Promise<ScheduleOptions> {
  const response = await fetch(path, { cache: 'no-store' })
  if (!response.ok) throw new Error()
  return response.json()
}

export function ContractSchedule({
  id,
  deadline,
  accepting,
  load = loadWeb,
  back,
  save,
}: {
  id: string
  deadline: string | null
  accepting: boolean
  load?: (path: string) => Promise<ScheduleOptions>
  back: () => void
  save: (schedule: Schedule) => void
}) {
  const [options, setOptions] = useState<ScheduleOptions>()
  const [failed, setFailed] = useState(false)
  const [calendar, setCalendar] = useState('')
  const [start, setStart] = useState('')
  useEffect(() => {
    let active = true
    load('/api/contracts/' + id + '/schedule')
      .then((result) => {
        if (!active) return
        const first = result.calendars[0]
        setOptions(result)
        setCalendar(first?.id ?? '')
        setStart(local(first?.starts_at ?? null))
      })
      .catch(() => active && setFailed(true))
    return () => {
      active = false
    }
  }, [id, load])

  const selected = options?.calendars.find((item) => item.id === calendar)
  const choice = options && scheduleChoice(calendar, start, options.duration_minutes, deadline)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (choice && new Date(choice.starts_at).getTime() > Date.now()) save(choice)
      }}
    >
      {failed ? (
        <p role="alert">Could not load calendars. Go back and try again.</p>
      ) : !options ? (
        <p role="status">Finding the next free time…</p>
      ) : !options.calendars.length ? (
        <p role="status">Create a calendar before scheduling this work.</p>
      ) : (
        <>
          <label>
            Calendar · {options.duration_minutes} minutes
            <select
              value={calendar}
              onChange={(event) => {
                const next = options.calendars.find((item) => item.id === event.target.value)
                setCalendar(event.target.value)
                setStart(local(next?.starts_at ?? null))
              }}
            >
              {options.calendars.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <p role="status">
            {selected?.starts_at
              ? 'We suggested the next free time on this calendar. You can move the event later.'
              : 'No free time found. Choose another calendar or enter a time.'}
          </p>
          <label>
            Start ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <input
              type="datetime-local"
              required
              min={local(new Date().toISOString())}
              max={local(deadline) || undefined}
              value={start}
              onChange={(event) => setStart(event.target.value)}
            />
          </label>
          {start && !choice && <p role="alert">Choose a future block that fits before the deadline.</p>}
          <p>Automatic pickup requires an online computer with contract pickup turned on.</p>
        </>
      )}
      <button type="button" onClick={back}>Back</button>
      {selected && (
        <button type="submit" className="primary" disabled={!choice}>
          {accepting ? 'Accept and schedule' : 'Save schedule'}
        </button>
      )}
    </form>
  )
}
