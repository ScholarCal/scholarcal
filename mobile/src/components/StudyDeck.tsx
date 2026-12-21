import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, BellOff, BellRing, ChevronRight, Layers, LoaderCircle, RotateCcw, Search } from 'lucide-react'
import { apiJson, patchJson, postJson } from '../lib/api'
import { useHorizontalSwipe } from '../hooks/useHorizontalSwipe'
import type { ReviewGrade } from '../../../lib/study/spacedRepetition'
import {
  GRADE_BUTTONS,
  afterGrade,
  cardHint,
  createReviewQueue,
  currentCard,
  previous,
  remaining,
  reveal,
  skip,
  startSession,
  studyCardsPath,
  type StudyDeckDto,
  type StudySession,
} from '../../../lib/study/studySession'

/** STD-006: flashcard study in the iOS/Android app; study nudges open this. */
export function StudyDeck({ onClose, onOpenNote }: { onClose: () => void; onOpenNote: (noteId: string) => void }) {
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [deck, setDeck] = useState<StudyDeckDto | null>(null)
  const [session, setSession] = useState<StudySession>(() => startSession([]))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nudgesOn, setNudgesOn] = useState<boolean | null>(null)
  const [enqueueReview] = useState(createReviewQueue)

  const load = useCallback(async (search: string) => {
    setLoading(true); setError(null)
    try {
      const result = await apiJson<StudyDeckDto>(studyCardsPath(search ? { query: search } : { mode: 'due' }))
      setDeck(result)
      setSession(startSession(result.cards ?? []))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load flashcards.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load('') }, [load])
  useEffect(() => {
    void apiJson<{ preferences: { enabled: boolean } }>('/api/study/nudges')
      .then((result) => setNudgesOn(result.preferences.enabled))
      .catch(() => setNudgesOn(null))
  }, [])

  const toggleNudges = async () => {
    if (nudgesOn === null) return
    const next = !nudgesOn
    setNudgesOn(next)
    try { await patchJson('/api/study/nudges', { enabled: next }) } catch { setNudgesOn(!next) }
  }

  const card = currentCard(session)
  // Grading moves on at once; the review saves in the background. A save that
  // fails leaves the card unreviewed, so it simply comes up again next time.
  const grade = (value: ReviewGrade) => {
    if (!card) return
    setError(null)
    setSession((current) => afterGrade(current, value))
    enqueueReview(card.key, () => postJson('/api/study/cards/review', { card_key: card.key, note_id: card.noteId, grade: value }))
      .catch(() => setError(`Couldn't save your answer for "${card.front.slice(0, 60)}". It will come up again.`))
  }

  // Swipe left for the next card, right for the previous one.
  const swipe = useHorizontalSwipe(useCallback((step: 1 | -1) => setSession((current) => step === 1 ? skip(current) : previous(current)), []))

  const resetToDue = () => { setQuery(''); setSubmitted(''); void load('') }

  return <div className="screen-content study-screen">
    <header className="screen-header">
      <button className="icon-button" aria-label="Back to notes" onClick={onClose}><ArrowLeft /></button>
      <div className="study-title"><p className="eyebrow">STUDY</p><h1>Recall</h1>{deck ? <p className="study-counts">{deck.due_count} due · {deck.new_count} new</p> : null}</div>
      {nudgesOn !== null ? <button className="icon-button" aria-label={nudgesOn ? 'Turn study reminders off' : 'Turn study reminders on'} aria-pressed={nudgesOn} onClick={() => void toggleNudges()}>{nudgesOn ? <BellRing /> : <BellOff />}</button> : null}
    </header>
    <form className="note-search" onSubmit={(event) => { event.preventDefault(); setSubmitted(query.trim()); void load(query.trim()) }}>
      <Search /><input aria-label="Search flashcards" value={query} placeholder="Search your notes as flashcards" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} />
    </form>
    {error && card ? <div className="notice error">{error}</div> : null}
    {loading ? <div className="empty-state"><LoaderCircle className="spin" /><p>Loading cards…</p></div>
      : error && !card ? <div className="empty-state"><p>{error}</p><button className="button secondary" onClick={() => void load(submitted)}>Try again</button></div>
      : !card ? <div className="empty-state"><Layers /><h3>{session.reviewed > 0 ? `Done: ${session.reviewed} reviewed` : submitted ? 'No cards match that search' : 'Nothing due right now'}</h3><p>Cards are short and come from your notes: formulas like F = ma, Q:/A: lines, term :: definition, a question followed by its answer, or a heading with a short section.</p>{session.reviewed > 0 || submitted ? <button className="button secondary" onClick={resetToDue}><RotateCcw /> Check the due queue</button> : null}</div>
      : <div className="study-card-wrap" {...swipe}>
        <div className="study-meta"><span>{remaining(session)} left{card.status === 'new' ? ' · new card' : card.status === 'scheduled' ? ' · not due yet' : ''}</span><button className="study-skip" onClick={() => setSession((current) => skip(current))}>Skip <ChevronRight /></button></div>
        <button className={`study-card${session.revealed ? ' revealed' : ''}`} aria-label={session.revealed ? 'Answer shown' : 'Show answer'} onClick={() => setSession((current) => reveal(current))}>
          <span className="eyebrow">{cardHint(card)}</span>
          <strong>{card.front}</strong>
          {session.revealed ? <p>{card.back}</p> : <small>Recall the answer, then tap to check. Swipe for the next card.</small>}
        </button>
        <button className="study-source" onClick={() => onOpenNote(card.noteId)}>From {card.noteTitle}{card.courseName ? ` · ${card.courseName}` : ''}</button>
        <div className="study-actions">{session.revealed
          ? <div className="study-grades" role="group" aria-label="How well did you remember it?">{GRADE_BUTTONS.map((button) => <button key={button.grade} className={`button ${button.grade === 'good' ? 'primary' : 'secondary'}`} onClick={() => grade(button.grade)}><span>{button.label}</span><small>{button.hint}</small></button>)}</div>
          : <button className="button primary study-reveal" onClick={() => setSession((current) => reveal(current))}>Show answer</button>}</div>
      </div>}
  </div>
}
