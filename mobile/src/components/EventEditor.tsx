import { EventParticipants } from '../../../lib/calendar/EventParticipants'
import { fixedInvitation } from '../../../lib/calendar/participants'
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Clock, MapPin, Share2, Timer, Trash2, UserPlus, Video, X } from 'lucide-react'
import type { CalendarEvent, ContactConnectionView } from '../types'
import { EventSharePanel } from '../../../lib/calendar/EventSharePanel'
import { API_ORIGIN, apiJson, deleteJson, patchJson, postJson } from '../lib/api'
import { Browser } from '@capacitor/browser'
import {
  conferenceLabel,
  conferenceRequestFields,
  safeConferenceLink,
  type ConferenceChoice,
} from '../lib/conferencing'
import { toDatetimeLocal } from '../lib/dates'
import { shareEvent } from '../lib/native'
import {
  EMPTY_SELECTION,
  defaultSelection,
  destinationOptions,
  destinationPayload,
  destinationSummary,
  isSelected,
  toggleDestination,
  type DestinationSelection,
  type UnifiedCalendar,
} from '../lib/eventDestinations'
import { canPinCountdown, pinCountdown } from '../lib/liveCountdown'
import { ModalSheet } from './ModalSheet'

type MeetingResult = { conferencing?: { status: string; error?: string } }
const providers = [['google_meet', 'google'], ['teams', 'microsoft'], ['zoom', 'zoom']] as const

const EMPTY_EVENT = {
  title: '', description: '', location: '', start_time: '', end_time: '', all_day: false,
}

export function EventEditor({ event: selected, online, onClose, onChanged }: {
  event: CalendarEvent | null
  online: boolean
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  // A mirrored event is edited through the local owner row, just like the dashboard.
  const event = useMemo(() => selected?.owned_user_event_id
    ? { ...selected, id: selected.owned_user_event_id, provider: 'local' as const }
    : selected, [selected])
  const editable = !event || (event.provider === 'local' && !event.is_read_only)
  const [form, setForm] = useState(() => event ? {
    title: event.title,
    description: event.description ?? '',
    location: event.location ?? '',
    start_time: toDatetimeLocal(new Date(event.start_time)),
    end_time: toDatetimeLocal(new Date(event.end_time)),
    all_day: event.all_day,
  } : (() => {
    const start = new Date(); start.setMinutes(0, 0, 0); start.setHours(start.getHours() + 1)
    const end = new Date(start); end.setHours(end.getHours() + 1)
    return { ...EMPTY_EVENT, start_time: toDatetimeLocal(start), end_time: toDatetimeLocal(end) }
  })())
  const [busy, setBusy] = useState(false)
  // Set once a new event exists but something after it failed. The sheet stays
  // open to say what, and Save then only closes — pressing it again must not
  // create the event a second time.
  const [savedWithProblems, setSavedWithProblems] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [pinning, setPinning] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conference, setConference] = useState<ConferenceChoice>('none')
  // Folded away until asked for: expanded, the picker was roughly a third of
  // the sheet's height for something most manual events never set.
  const [showConference, setShowConference] = useState(false)
  const [calendars, setCalendars] = useState<UnifiedCalendar[]>([])
  const [destination, setDestination] = useState<DestinationSelection>(EMPTY_SELECTION)
  const [connections, setConnections] = useState<ContactConnectionView[]>([])
  const [participantIds, setParticipantIds] = useState<string[]>([])

  // Only for a new event: an existing one already lives somewhere, and moving
  // it between calendars is a different operation than choosing where to put
  // one. A failure here leaves the single ScholarCal option, which still saves.
  useEffect(() => {
    if (event) return
    let live = true
    void Promise.all([
      apiJson<{ calendars: UnifiedCalendar[] }>('/api/unified/calendars'),
      apiJson<{ calendars?: Array<{ id: string; name?: string | null; color?: string | null; role?: 'owner' | 'editor' | 'viewer' }> }>('/api/calendars')
        .catch(() => ({ calendars: [] })),
    ]).then(([result, shared]) => {
        if (!live) return
        const rows = (result.calendars ?? []).map((calendar) => ({ ...calendar, source: 'external' as const }))
        const sharedRows = (shared.calendars ?? [])
          .filter((calendar) => calendar.role === 'owner' || calendar.role === 'editor')
          .map((calendar) => ({
            id: calendar.id,
            name: calendar.name,
            color: calendar.color,
            provider: 'scholarcal',
            source: 'shared' as const,
            role: calendar.role,
            writable: true,
          }))
        const allCalendars = [...rows, ...sharedRows]
        setCalendars(allCalendars)
        setDestination(defaultSelection(allCalendars))
      })
      .catch(() => undefined)
    apiJson<{ connections: ContactConnectionView[] }>('/api/contacts/connections')
      .then((result) => { if (live) setConnections(result.connections.filter((connection) => connection.status === 'active')) })
      .catch(() => undefined)
    return () => { live = false }
  }, [event])
  const personal = event ? !event.shared_calendar_id : destination.sharedCalendarIds.length === 0
  const [active, setActive] = useState<string[] | null>(null)
  useEffect(() => {
    if (!showConference) return
    let live = true
    const refresh = () => {
      void apiJson<{ connections: { provider: string; status: string }[] }>('/api/integrations/status')
        .then(({ connections }) => {
          if (live) setActive(connections.filter(c => c.status === 'active').map(c => c.provider))
        })
        .catch(() => { if (live) setError('Could not check connected accounts.') })
    }
    refresh()
    const listener = Browser.addListener('browserFinished', refresh)
    return () => { live = false; void listener.then(handle => handle.remove()) }
  }, [showConference])

  async function connect(provider: 'google' | 'microsoft' | 'zoom') {
    try {
      const url = provider === 'zoom'
        ? API_ORIGIN + '/auth/signin?returnTo=' + encodeURIComponent('/api/integrations/zoom/oauth/start')
        : (await postJson<{ authorizationUrl: string }>('/api/integrations/oauth/native/start', {
          provider, capability: 'calendar',
        })).authorizationUrl
      await Browser.open({ url, presentationStyle: 'popover' })
    } catch { setError('Could not open the connection. Try again in Settings.') }
  }

  const conferenceLink = safeConferenceLink(event?.conference_link)

  // Selecting a participant here never writes to their calendar directly —
  // it sends a fixed scheduling invitation for this exact interval through
  // the same accept/decline/negotiation machinery Contacts already uses.
  // Nothing appears on their calendar until they accept it there.
  const invite = async (createdEventId: string, startTimeIso: string, endTimeIso: string) => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const failures: string[] = []
    for (const connectionId of participantIds) {
      const peerName = connections.find((connection) => connection.id === connectionId)?.peer.name ?? 'that contact'
      try {
        await postJson('/api/calendar-invitations', fixedInvitation(createdEventId, connectionId, timezone))
      } catch {
        failures.push(peerName)
      }
    }
    return failures
  }

  const save = async () => {
    if (savedWithProblems) { onClose(); return }
    setBusy(true); setError(null)
    try {
      const payload = {
        ...(event ? { id: event.id } : {}),
        title: form.title.trim(),
        description: form.description.trim() || null,
        location: form.location.trim() || null,
        start_time: new Date(form.start_time).toISOString(),
        end_time: new Date(form.end_time).toISOString(),
        all_day: form.all_day,
        ...(personal ? conferenceRequestFields(conference) : {}),
        // Only when the picker was shown: if the calendars never loaded, the
        // person chose nothing, and the route's saved defaults still apply.
        ...(!event && calendars.some((calendar) => calendar.writable) ? destinationPayload(destination) : {}),
      }
      if (new Date(payload.end_time) <= new Date(payload.start_time)) throw new Error('End time must be after start time.')
      if (event) {
        const result = await patchJson<MeetingResult>('/api/events', payload)
        await onChanged()
        if (result.conferencing?.status === 'failed') {
          setSavedWithProblems(true)
          setError(result.conferencing.error || 'Event saved without a meeting link.')
        } else onClose()
      } else {
        const created = await postJson<MeetingResult & { data?: { id?: string }; sharedCalendarError?: string }>('/api/events', payload)
        const createdId = created.data?.id
        const failures = createdId && participantIds.length > 0
          ? await invite(createdId, payload.start_time, payload.end_time)
          : []
        await onChanged()
        // The event itself is saved either way — a failed invitation send or a
        // refused extra calendar must not look like the whole save failed, but
        // it also must not be silently lost, so the sheet stays open to say so.
        const problems = [
          ...(created.conferencing?.status === 'failed' ? ['the meeting link could not be added'] : []),
          ...(created.sharedCalendarError ? ['it could not be added to every shared calendar you picked'] : []),
          ...(failures.length > 0 ? [`the invitation to ${failures.join(', ')} could not be sent (invite them again from Contacts)`] : []),
        ]
        if (problems.length > 0) {
          setSavedWithProblems(true)
          setError(`Saved, but ${problems.join(', and ')}.`)
        } else onClose()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save event.')
    } finally { setBusy(false) }
  }

  const remove = async () => {
    if (!event || !window.confirm(`Delete “${event.title}”?`)) return
    setBusy(true); setError(null)
    try {
      await apiJson(`/api/events?id=${encodeURIComponent(event.id)}`, { method: 'DELETE' })
      await onChanged(); onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to delete event.') }
    finally { setBusy(false) }
  }

  async function pinToLockScreen() {
    if (!event || pinning) return
    setPinning(true)
    setError(null)
    try {
      await pinCountdown(event)
      setPinned(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start the Live Activity.')
    } finally {
      setPinning(false)
    }
  }

  return (
    <ModalSheet onClose={onClose} labelledBy="event-editor-title">
        <div className="section-heading">
          <div><p className="eyebrow">{event ? event.provider : 'SCHOLARCAL'}</p><h2 id="event-editor-title">{event ? 'Event details' : 'New event'}</h2></div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X /></button>
        </div>
        {editable ? (
          <div className="form-stack">
            <label>Title<input value={form.title} required onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <div className="form-row">
              <label>Starts<input type="datetime-local" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} /></label>
              <label>Ends<input type="datetime-local" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} /></label>
            </div>
            <label>Location<input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
            <label>Notes<textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="toggle-line"><input type="checkbox" checked={form.all_day} onChange={(e) => setForm({ ...form, all_day: e.target.checked })} /> All-day event</label>
            {/* Hidden when there is nothing to choose between: an account with
                no writable connection would see a one-option menu. */}
            {!event && calendars.some((calendar) => calendar.writable) ? (
              <fieldset className="destination-picker">
                <legend>Add to calendars</legend>
                {/* Checkboxes rather than a select: several provider calendars
                    can be chosen at once, and a dropdown reads as pick-one. */}
                <ul className="destination-list">
                  {destinationOptions(calendars).map((option) => (
                    <li key={`${option.kind}:${option.id}`}>
                      <label className="toggle-line">
                        <input
                          type="checkbox"
                          checked={isSelected(destination, option)}
                          onChange={() => setDestination((current) => toggleDestination(current, option))}
                        />
                        {option.label}
                        {option.kind === 'shared' ? <span className="destination-tag">Shared</span> : null}
                      </label>
                    </li>
                  ))}
                </ul>
                <small>{destinationSummary(destination, destinationOptions(calendars))}</small>
              </fieldset>
            ) : null}
            {/* Hidden with no connections: nothing to invite. Selecting someone
                here never writes to their calendar — it sends them a fixed
                invitation they still have to accept, same as the Contacts
                composer, just started from the event instead of the contact. */}
            {!event && connections.length > 0 ? (
              <fieldset className="destination-picker">
                <legend><UserPlus size={14} /> Invite participants</legend>
                <ul className="destination-list">
                  {connections.map((connection) => (
                    <li key={connection.id}>
                      <label className="toggle-line">
                        <input
                          type="checkbox"
                          checked={participantIds.includes(connection.id)}
                          onChange={() => setParticipantIds((current) => current.includes(connection.id)
                            ? current.filter((id) => id !== connection.id)
                            : [...current, connection.id])}
                        />
                        {connection.peer.name}
                      </label>
                    </li>
                  ))}
                </ul>
                <small>{participantIds.length === 0
                  ? "They won't see this until you invite them."
                  : `${participantIds.length} invitation${participantIds.length === 1 ? '' : 's'} will be sent once this is saved. Nothing shows on their calendar until they accept.`}</small>
              </fieldset>
            ) : null}
            {personal ? (
              <fieldset className="conference-picker">
                <button
                  type="button"
                  className="conference-summary"
                  aria-expanded={showConference}
                  onClick={() => setShowConference((open) => !open)}
                >
                  <Video size={16} />
                  <span>Add video meeting</span>
                  <em>{conferenceLabel(conference) ?? 'None'}</em>
                  <ChevronDown size={16} className={showConference ? 'flipped' : undefined} />
                </button>
                <div className="conference-options" hidden={!showConference}>
                  {!active ? <small>Checking accounts…</small> : providers.map(([choice, provider]) => (
                    active.includes(provider)
                      ? <button key={choice} type="button"
                          className={`button compact ${conference === choice ? 'primary' : 'secondary'}`}
                          aria-pressed={conference === choice}
                          onClick={() => setConference(current => current === choice ? 'none' : choice)}>
                          {conferenceLabel(choice)}
                        </button>
                      : <button key={choice} type="button" className="button compact secondary"
                          onClick={() => void connect(provider)}>Connect {conferenceLabel(choice)}</button>
                  ))}
                </div>
                <small hidden={!showConference}>Meet and Teams use your connected writable Google or Microsoft calendar. Zoom uses your connected Zoom account.</small>
              </fieldset>
            ) : null}
          </div>
        ) : event ? (
          <div className="detail-stack">
            <h3>{event.title}</h3>
            <p><Clock size={16} /> {new Date(event.start_time).toLocaleString()} – {new Date(event.end_time).toLocaleString()}</p>
            {event.location ? <p><MapPin size={16} /> {event.location}</p> : null}
            {event.description ? <p className="event-notes">{event.description}</p> : null}
            <div className="notice">Events imported from {event.provider} are read-only in ScholarCal. Edit them in the source calendar.</div>
          </div>
        ) : null}
        {event && <EventParticipants key={event.id} id={event.owned_user_event_id ?? event.id}
          request={apiJson} readOnly={event.is_read_only} />}
        {conferenceLink ? (
          <a className="button secondary full conference-link" href={conferenceLink} target="_blank" rel="noopener noreferrer">
            <Video size={17} /> Join meeting
          </a>
        ) : null}
        {event && sharing && <EventSharePanel key={event.id} buttonClass="button primary compact"
          create={async includeNotes => {
            const { path } = await postJson<{ path: string }>(`/api/events/${event.id}/share`, {
              includeNotes, external: event.provider !== 'local',
            })
            return API_ORIGIN + path
          }}
          send={url => shareEvent(event, url)}
          revoke={() => deleteJson(`/api/events/${event.id}/share`)}
        />}
        {error ? <div className="notice error">{error}</div> : null}
        {pinned && <p role="status" className="muted">Countdown pinned to your Lock Screen.</p>}
        <div className="sheet-actions">
          {event && canPinCountdown(event) && <button type="button" className="button secondary"
            aria-label="Pin to Lock Screen and Dynamic Island" title="Pin to Lock Screen and Dynamic Island"
            disabled={pinning || pinned || busy} onClick={() => void pinToLockScreen()}><Timer size={17} /></button>}
          {event && !event.is_read_only ? <button type="button" className="button secondary" aria-expanded={sharing} onClick={() => setSharing(!sharing)}><Share2 size={17} /> Share</button> : null}
          {event && editable ? <button className="button danger" aria-label="Delete event" disabled={!online || busy} onClick={() => void remove()}><Trash2 size={17} /></button> : null}
          {editable ? <button className="button primary grow" disabled={!online || busy || !form.title.trim()} onClick={() => void save()}>{busy ? 'Saving…' : savedWithProblems ? 'Done' : 'Save'}</button> : null}
        </div>
    </ModalSheet>
  )
}
