'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTheme } from 'next-themes'
import type { CompanionDeck, CompanionDeckSummary } from '@/lib/companion/flashcardDecks'
import { deckProgressKey, readDeckProgress, reviewCards, shuffledCardIds, type CardMark, type DeckProgress } from './deckReview'

const control = 'rounded-md border border-border bg-background px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40'
const select = control + ' w-full min-w-0'

async function loadDeckSummaries(signal: AbortSignal) {
  const decks: CompanionDeckSummary[] = []
  let after: string | null = null
  do {
    const url = after ? '/api/companion/decks?after=' + encodeURIComponent(after) : '/api/companion/decks'
    const response = await fetch(url, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('Could not load decks')
    const page: { decks: CompanionDeckSummary[]; next: string | null } = await response.json()
    if (page.next && page.next === after) throw new Error('Deck list did not advance')
    decks.push(...page.decks)
    after = page.next
  } while (after)
  return decks.sort((a, b) => a.title.localeCompare(b.title) || (a.course ?? '').localeCompare(b.course ?? ''))
}

export function CompanionDecks({ userId, initialDeckId, onBack }: {
  userId: string
  initialDeckId?: string
  onBack: () => void
}) {
  const [decks, setDecks] = useState<CompanionDeckSummary[] | null>(null)
  const [activeId, setActiveId] = useState(initialDeckId ?? '')
  const [deck, setDeck] = useState<CompanionDeck | null>(null)
  const [listError, setListError] = useState(false)
  const [failedDeckId, setFailedDeckId] = useState<string | null>(null)
  const [listAttempt, setListAttempt] = useState(0)
  const [deckAttempt, setDeckAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void loadDeckSummaries(signal).then((items) => {
      if (signal.aborted) return
      setDecks(items)
      setActiveId((id) => items.some((item) => item.id === id) ? id : items[0]?.id ?? '')
    }).catch(() => { if (!signal.aborted) setListError(true) })
    return () => controller.abort()
  }, [listAttempt])

  useEffect(() => {
    if (!activeId || !decks) return
    const controller = new AbortController()
    const { signal } = controller
    void fetch('/api/companion/decks/' + encodeURIComponent(activeId), { cache: 'no-store', signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load deck')
        const data: { deck: CompanionDeck } = await response.json()
        if (!signal.aborted) setDeck(data.deck)
      }).catch(() => { if (!signal.aborted) setFailedDeckId(activeId) })
    return () => controller.abort()
  }, [activeId, decks, deckAttempt])

  return <section aria-label="Flashcard decks" className="min-w-0 space-y-2 px-3 py-2.5 text-xs">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Flashcard decks</h2>
      <span className="flex items-center gap-2">
        <ThemeSwitch />
        <button type="button" className="text-primary hover:underline" onClick={onBack}>Back to agenda</button>
      </span>
    </div>
    {listError ? <div role="status" className="flex items-center justify-between gap-2 text-muted-foreground">
      Could not load decks.
      <button type="button" className={control} onClick={() => { setListError(false); setListAttempt(listAttempt + 1) }}>Retry</button>
    </div> : !decks ? <p role="status" className="text-muted-foreground">Loading decks…</p>
      : !decks.length ? <p className="text-muted-foreground">No flashcard decks yet.</p>
        : <>
          <label className="block space-y-1">
            <span className="font-medium text-muted-foreground">Deck</span>
            <select className={select} value={activeId} onChange={(event) => {
              setDeck(null)
              setFailedDeckId(null)
              setActiveId(event.target.value)
            }}>
              {decks.map((item) => <option key={item.id} value={item.id}>
                {item.title}{item.course ? ` · ${item.course}` : ''}
              </option>)}
            </select>
          </label>
          {deck?.id === activeId ? <DeckReview key={deck.id} userId={userId} deck={deck} />
            : failedDeckId === activeId ? <div role="status" className="flex items-center justify-between gap-2 text-muted-foreground">
              Could not load this deck.
              <button type="button" className={control} onClick={() => { setFailedDeckId(null); setDeckAttempt(deckAttempt + 1) }}>Retry</button>
            </div> : <p role="status" className="text-muted-foreground">Loading cards…</p>}
        </>}
  </section>
}

function DeckReview({ userId, deck }: { userId: string; deck: CompanionDeck }) {
  const storageKey = deckProgressKey(userId, deck.id)
  const [progress, setProgress] = useState(() => {
    try { return readDeckProgress(localStorage.getItem(storageKey), deck.cards) }
    catch { return readDeckProgress(null, deck.cards) }
  })
  const [topic, setTopic] = useState<string | null>(null)
  const [missedOnly, setMissedOnly] = useState(false)
  const [order, setOrder] = useState<string[] | null>(null)
  const [flippedId, setFlippedId] = useState<string | null>(null)
  const cardButton = useRef<HTMLButtonElement>(null)
  const topics = [...new Set(deck.cards.map((card) => card.topic ?? ''))].sort((a, b) => a.localeCompare(b))
  const { visible, index } = reviewCards(deck.cards, progress, topic, missedOnly, order)
  const card = visible[index]
  const answer = card?.id === flippedId

  useEffect(() => {
    if (document.activeElement === document.body) cardButton.current?.focus()
  }, [])

  function save(next: DeckProgress) {
    setProgress(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* A blocked disk keeps this session usable. */ }
  }

  function selectCard(next: number) {
    if (!visible[next] || next === index) return
    setFlippedId(null)
    save({ ...progress, cardId: visible[next].id })
  }

  function flip() {
    if (!card) return
    setFlippedId(answer ? null : card.id)
    if (progress.cardId !== card.id) save({ ...progress, cardId: card.id })
  }

  function mark(value: CardMark) {
    if (!card) return
    setFlippedId(null)
    save({ cardId: visible[index + 1]?.id ?? card.id, marks: { ...progress.marks, [card.id]: value } })
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement
    if (target.matches('select, input, textarea, [contenteditable]')) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      selectCard(index + (event.key === 'ArrowLeft' ? -1 : 1))
    }
    if (event.key === ' ' && (target === event.currentTarget || target === cardButton.current)) {
      event.preventDefault()
      if (!event.repeat) flip()
    }
  }

  if (!deck.cards.length) return <p className="text-muted-foreground">This note has no Q/A cards.</p>

  return <section aria-label="Review cards" tabIndex={0} onKeyDown={onKeyDown}
    className="space-y-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    {topics.some(Boolean) && <label className="block space-y-1">
      <span className="font-medium text-muted-foreground">Topic</span>
      <select className={select} value={topic === null ? 'all' : String(topics.indexOf(topic))}
        onChange={(event) => { setFlippedId(null); setTopic(event.target.value === 'all' ? null : topics[Number(event.target.value)]) }}>
        <option value="all">All topics</option>
        {topics.map((item, i) => <option key={item} value={i}>{item || 'Uncategorized'}</option>)}
      </select>
    </label>}
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground">
      <label className="flex items-center gap-1.5"><input className="accent-primary" type="checkbox" checked={order !== null}
        onChange={(event) => setOrder(event.target.checked ? shuffledCardIds(deck.cards) : null)} /> Shuffle</label>
      <label className="flex items-center gap-1.5"><input className="accent-primary" type="checkbox" checked={missedOnly}
        onChange={(event) => { setFlippedId(null); setMissedOnly(event.target.checked) }} /> Review missed only</label>
    </div>
    {!card ? <p role="status" className="rounded-md border border-dashed border-border p-3 text-muted-foreground">No missed cards in this view.</p>
      : <>
        <button type="button" ref={cardButton} onClick={flip} aria-label={answer ? 'Show question' : 'Show answer'}
          aria-keyshortcuts="Space" className="block w-full rounded-lg border border-primary/25 bg-primary/5 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted-foreground">
            <span>{answer ? 'Answer' : 'Question'}</span>
            <span aria-live="polite">{index + 1} / {visible.length}</span>
          </span>
          <span aria-live="polite" className="mt-1.5 block max-h-28 min-h-8 overflow-y-auto break-words text-sm font-medium leading-snug">
            {answer ? card.a : card.q}
          </span>
          {answer && card.source && <span className="mt-2 block break-words text-[11px] text-muted-foreground">{card.source}</span>}
        </button>
        <div className="flex items-center gap-1.5">
          <button type="button" className={control} aria-label="Previous card" aria-keyshortcuts="ArrowLeft" disabled={index === 0}
            onClick={() => selectCard(index - 1)}>←</button>
          <button type="button" className={control} aria-label="Next card" aria-keyshortcuts="ArrowRight" disabled={index + 1 === visible.length}
            onClick={() => selectCard(index + 1)}>→</button>
          <div className="ml-auto flex gap-1.5">
            <button type="button" aria-pressed={progress.marks[card.id] === 'got-it'} className={control + ' aria-pressed:border-primary aria-pressed:text-primary'}
              onClick={() => mark('got-it')}>Got it</button>
            <button type="button" aria-pressed={progress.marks[card.id] === 'missed'} className={control + ' aria-pressed:border-amber-600 aria-pressed:text-amber-700 dark:aria-pressed:text-amber-400'}
              onClick={() => mark('missed')}>Missed</button>
          </div>
        </div>
        <div aria-label="Jump to card" role="group" className="flex max-h-[4.5rem] flex-wrap gap-1 overflow-y-auto pb-0.5">
          {visible.map((item, i) => {
            const marked = progress.marks[item.id]
            return <button type="button" key={item.id} aria-label={`Card ${i + 1}${marked ? marked === 'got-it' ? ', got it' : ', missed' : ''}`}
              aria-current={item.id === card.id ? 'step' : undefined}
              className={control + ' min-w-7 px-1 tabular-nums aria-[current=step]:border-primary aria-[current=step]:bg-primary/10'
                + (marked === 'missed' ? ' text-amber-700 dark:text-amber-400' : marked === 'got-it' ? ' text-primary' : '')}
              onClick={() => selectCard(i)}>{i + 1}</button>
          })}
        </div>
      </>}
    <a className="inline-block text-primary hover:underline" href={'/notes?id=' + encodeURIComponent(deck.id)} target="_blank" rel="noreferrer">Open deck note</a>
  </section>
}

/** STD-012: light or dark for the deck panel (the app-wide theme, so the panel and agenda match). */
export function ThemeSwitch() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme !== 'light'
  return <button type="button" className={control} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
    onClick={() => setTheme(dark ? 'light' : 'dark')}>{dark ? '☀ Light' : '☾ Dark'}</button>
}
