import { useEffect, useState } from 'react'
import { CalendarDays, ChevronRight, LoaderCircle, Search, X } from 'lucide-react'
import { apiJson } from '../lib/api'
import { parseSearchDate } from '../lib/searchDateParsing'
import { ModalSheet } from './ModalSheet'

type SearchEvent = {
  id: string
  title: string
  location: string | null
  start_time: string
  all_day: boolean
}

const DEBOUNCE_MS = 300

export function CalendarSearchSheet({ onClose, onSelectDate }: { onClose: () => void; onSelectDate: (date: Date) => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchEvent[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setResults([]); setError(null); setSearching(false)
      return
    }
    let live = true
    setSearching(true)
    const timer = setTimeout(() => {
      apiJson<{ events: SearchEvent[] }>(`/api/unified/events/search?q=${encodeURIComponent(trimmed)}`)
        .then((result) => { if (live) { setResults(result.events); setError(null) } })
        .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : 'Search failed.') })
        .finally(() => { if (live) setSearching(false) })
    }, DEBOUNCE_MS)
    return () => { live = false; clearTimeout(timer) }
  }, [query])

  const dateMatch = parseSearchDate(query)

  return (
    <ModalSheet onClose={onClose} labelledBy="event-search-title">
      <div className="section-heading">
        <h2 id="event-search-title">Search</h2>
      </div>
      <div className="note-search">
        <Search />
        <input
          autoFocus
          aria-label="Search events by title or date"
          value={query}
          placeholder="Search titles, or type a date"
          onChange={(event) => setQuery(event.target.value)}
        />
        {query ? <button type="button" className="note-search-clear" aria-label="Clear search" onClick={() => setQuery('')}><X size={11} /></button> : null}
      </div>
      {dateMatch ? (
        <button type="button" className="event-search-result event-search-date" onClick={() => onSelectDate(dateMatch)}>
          <span className="event-search-result-icon"><CalendarDays /></span>
          <span className="event-search-result-main">
            <strong>Go to date</strong>
            <small>{dateMatch.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</small>
          </span>
          <ChevronRight />
        </button>
      ) : null}
      {searching ? <div className="sheet-loading"><LoaderCircle className="spin" /> Searching…</div> : null}
      {error ? <div className="notice error">{error}</div> : null}
      {!searching && !error && !dateMatch && query.trim().length >= 2 && results.length === 0 ? (
        <p className="empty-hint">No matching events.</p>
      ) : null}
      <div className="event-search-results">
        {results.map((event) => (
          <button type="button" key={event.id} className="event-search-result" onClick={() => onSelectDate(new Date(event.start_time))}>
            <span className="event-search-result-main">
              <strong>{event.title}</strong>
              <small>
                {new Date(event.start_time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                {event.location ? ` · ${event.location}` : ''}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
    </ModalSheet>
  )
}
