import React, { useEffect, useState } from 'react'

export type ScheduleOptions = {
  calendars: Array<{ id: string; name: string; starts_at: string | null }>
  duration_minutes: number
}
type Schedule = { calendar_id: string; starts_at: string; duration_minutes: number }

export function local(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function validMinutes(minutes: number) {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440
}

export function scheduleChoice(
  calendar: string,
  start: string,
  minutes: number,
  deadline: string | null,
  suggested?: string | null
): Schedule | null {
  if (!validMinutes(minutes)) return null
  // Retain the server's exact instant if the suggested time occurs twice when clocks go back.
  const time = new Date(suggested && local(suggested) === start ? suggested : start)
  if (!calendar || !Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) return null
  if (local(time.toISOString()) !== start) return null
  if (deadline && time.getTime() + minutes * 60000 > Date.parse(deadline)) return null
  return { calendar_id: calendar, starts_at: time.toISOString(), duration_minutes: minutes }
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
  const [expired, setExpired] = useState(false)
  const [duration, setDuration] = useState('')
  const [request, setRequest] = useState<{ minutes: number; calendar: string }>()
  useEffect(() => {
    let active = true
    const query = request ? '?duration_minutes=' + request.minutes : ''
    load('/api/contracts/' + id + '/schedule' + query)
      .then((result) => {
        if (!active) return
        const first = result.calendars.find((item) => item.id === request?.calendar) ?? result.calendars[0]
        setOptions(result)
        setExpired(false)
        setDuration(String(result.duration_minutes))
        setCalendar(first?.id ?? '')
        setStart(local(first?.starts_at ?? null))
      })
      .catch(() => active && setFailed(true))
    return () => {
      active = false
    }
  }, [id, load, request])

  const selected = options?.calendars.find((item) => item.id === calendar)
  const minutes = Number(duration)
  const choice = selected && scheduleChoice(calendar, start, minutes, deadline, selected.starts_at)
  const suggested = selected?.starts_at && start === local(selected.starts_at) && minutes === options?.duration_minutes
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!choice) return
        if (Date.parse(choice.starts_at) <= Date.now()) {
          setExpired(true)
          return
        }
        save(choice)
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
            Calendar
            <select
              value={calendar}
              onChange={(event) => {
                const next = options.calendars.find((item) => item.id === event.target.value)
                setCalendar(event.target.value)
                setExpired(false)
                setStart(local(next?.starts_at ?? null))
              }}
            >
              {options.calendars.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Estimated runtime in minutes
            <input
              type="number"
              required
              min={1}
              max={1440}
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
            />
          </label>
          {!suggested || expired ? (
            <button
              type="button"
              disabled={!validMinutes(minutes)}
              onClick={() => {
                setOptions(undefined)
                setRequest({ minutes, calendar })
              }}
            >
              Find a free time
            </button>
          ) : accepting ? (
            <p role="status">We suggested the next free time on this calendar.</p>
          ) : null}
          {!selected?.starts_at && (
            <p role="status">No free time found. Choose another calendar or enter a time.</p>
          )}
          <label>
            Start ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <input
              type="datetime-local"
              required
              min={local(new Date().toISOString())}
              max={local(deadline) || undefined}
              value={start}
              onChange={(event) => {
                setExpired(false)
                setStart(event.target.value)
              }}
            />
          </label>
          {!validMinutes(minutes) ? (
            <p role="alert">Enter a whole number from 1 to 1,440.</p>
          ) : start && !choice ? (
            <p role="alert">Choose a future block that fits before the deadline.</p>
          ) : null}
          <p>
            You can move the event later. Automatic pickup requires an online computer with pickup turned on.
          </p>
        </>
      )}
      <button type="button" onClick={back}>
        Back
      </button>
      {selected && (
        <button type="submit" className="primary" disabled={!choice}>
          {accepting ? 'Accept and schedule' : 'Save schedule'}
        </button>
      )}
    </form>
  )
}
