'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, BellOff, BellRing, Layers, Loader2, RotateCcw, Search } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { ReviewGrade } from '@/lib/study/spacedRepetition'
import {
  GRADE_BUTTONS,
  afterGrade,
  cardHint,
  createReviewQueue,
  currentCard,
  remaining,
  reveal,
  skip,
  startSession,
  studyCardsPath,
  type StudyDeckDto,
  type StudySession,
} from '@/lib/study/studySession'

/**
 * STD-006: flashcards from the owner's notes. Search to drill a topic, or work
 * through the due queue that study nudges link to (`/notes?study=due`).
 */
export function FlashcardStudy({ onClose, onOpenNote }: { onClose: () => void; onOpenNote: (noteId: string) => void }) {
  const [query, setQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [deck, setDeck] = useState<StudyDeckDto | null>(null)
  const [session, setSession] = useState<StudySession>(() => startSession([]))
  const [enqueueReview] = useState(createReviewQueue)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nudgesOn, setNudgesOn] = useState<boolean | null>(null)

  const load = useCallback(async (search: string) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(studyCardsPath(search ? { query: search } : { mode: 'due' }), { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as StudyDeckDto & { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Could not load your flashcards.')
      setDeck(body)
      setSession(startSession(body.cards ?? []))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your flashcards.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load('') }, [load])

  useEffect(() => {
    void fetch('/api/study/nudges', { credentials: 'include' })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => setNudgesOn(body?.preferences?.enabled ?? null))
      .catch(() => setNudgesOn(null))
  }, [])

  const toggleNudges = async (enabled: boolean) => {
    setNudgesOn(enabled)
    const response = await fetch('/api/study/nudges', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }).catch(() => null)
    if (!response?.ok) setNudgesOn(!enabled)
  }

  const card = currentCard(session)

  // Grading moves on at once; the review saves in the background. A failed
  // save leaves the card unreviewed, so it comes up again next time.
  const grade = (value: ReviewGrade) => {
    if (!card) return
    setError(null)
    setSession((current) => afterGrade(current, value))
    void enqueueReview(card.key, () => fetch('/api/study/cards/review', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card_key: card.key, note_id: card.noteId, grade: value }),
    })).then(async (response) => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string }
        throw new Error(body.error ?? 'Could not save that review.')
      }
    }).catch(() => setError(`Couldn't save your answer for "${card.front.slice(0, 60)}". It will come up again.`))
  }

  const searching = Boolean(deck?.query)

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
      <header className="flex flex-wrap items-center gap-3 border-b p-4">
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onClose}>
          <ArrowLeft className="h-4 w-4" /> Notes
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-lg font-semibold"><Layers className="h-5 w-5" /> Study</h1>
          {deck ? (
            <p className="text-xs text-muted-foreground">
              {deck.due_count} due · {deck.new_count} new · {deck.total_cards} cards from your notes
            </p>
          ) : null}
        </div>
        {nudgesOn !== null ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {nudgesOn ? <BellRing className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            Study reminders
            <Switch checked={nudgesOn} onCheckedChange={(value) => void toggleNudges(value)} aria-label="Study reminders" />
          </label>
        ) : null}
      </header>

      <form
        className="flex gap-2 border-b p-4"
        onSubmit={(event) => {
          event.preventDefault()
          setSubmittedQuery(query.trim())
          void load(query.trim())
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9 pl-8"
            placeholder="Search your notes as flashcards"
            aria-label="Search flashcards"
          />
        </div>
        <Button type="submit" size="sm">Search</Button>
        {submittedQuery ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => { setQuery(''); setSubmittedQuery(''); void load('') }}>
            Due now
          </Button>
        ) : null}
      </form>

      <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4">
        {loading ? (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading cards…</span>
        ) : error && !card ? (
          <div className="text-center">
            <p className="text-sm text-destructive">{error}</p>
            <Button type="button" variant="outline" className="mt-3" onClick={() => void load(submittedQuery)}>Try again</Button>
          </div>
        ) : !card ? (
          <div className="max-w-sm text-center">
            <Layers className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            <h2 className="text-lg font-semibold">
              {session.reviewed > 0 ? `Done: ${session.reviewed} reviewed` : searching ? 'No cards match that search' : 'Nothing due right now'}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Cards are short and come from your notes: formulas like <code>F = ma</code>, <code>Q:</code>/<code>A:</code> lines, <code>term :: definition</code>, a question followed by its answer, or a heading with a short section.
            </p>
            {session.reviewed > 0 || searching ? (
              <Button type="button" variant="outline" className="mt-4 gap-1.5" onClick={() => { setQuery(''); setSubmittedQuery(''); void load('') }}>
                <RotateCcw className="h-4 w-4" /> Check the due queue
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="w-full max-w-xl">
            <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>{remaining(session)} left{card.status === 'new' ? ' · new card' : card.status === 'scheduled' ? ' · not due yet' : ''}</span>
              <button type="button" className="font-medium hover:underline" onClick={() => setSession((current) => skip(current))}>Skip ›</button>
            </div>
            <button
              type="button"
              className="w-full rounded-xl border bg-card p-6 text-left shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={session.revealed ? 'Answer shown' : 'Show answer'}
              onClick={() => setSession((current) => reveal(current))}
            >
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{cardHint(card)}</p>
              <p className="mt-2 text-xl font-semibold">{card.front}</p>
              {session.revealed ? (
                <p className="mt-4 whitespace-pre-wrap border-t pt-4 text-base">{card.back}</p>
              ) : (
                <p className="mt-6 text-sm text-muted-foreground">Recall the answer, then tap to check.</p>
              )}
            </button>
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <button type="button" className="underline-offset-2 hover:underline" onClick={() => onOpenNote(card.noteId)}>
                From {card.noteTitle}{card.courseName ? ` · ${card.courseName}` : ''}
              </button>
              {error ? <span className="text-destructive">{error}</span> : null}
            </div>
            {session.revealed ? (
              <div className="mt-4 grid grid-cols-4 gap-2" role="group" aria-label="How well did you remember it?">
                {GRADE_BUTTONS.map((button) => (
                  <Button
                    key={button.grade}
                    type="button"
                    variant={button.grade === 'good' ? 'default' : 'outline'}
                    
                    className="flex h-auto flex-col py-2"
                    onClick={() => grade(button.grade)}
                  >
                    <span>{button.label}</span>
                    <span className="text-[10px] font-normal opacity-70">{button.hint}</span>
                  </Button>
                ))}
              </div>
            ) : (
              <Button type="button" className="mt-4 w-full" onClick={() => setSession((current) => reveal(current))}>Show answer</Button>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
