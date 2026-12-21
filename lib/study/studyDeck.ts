/**
 * STD-002..STD-004: the owner's flashcard deck, review history and study
 * nudges. Every query is owner-filtered explicitly, because the API-key and
 * cron paths run on the service-role client where RLS is off.
 */
import { selectAll } from '@/lib/knowledge/sources'
import { MAX_CARDS_PER_NOTE, deriveNoteFlashcards, searchFlashcards, type Flashcard, type FlashcardSourceNote } from './flashcards'
import { cardSourceLabel, eventAt, isPlaceholderTitle, type CalendarSpan } from './cardLabels'
import { readStoredMeetingCards, type MeetingStudyCard } from './meetingCards'
import {
  buildStudyQueue,
  nextReviewState,
  withReviewStatus,
  type QueuedCard,
  type ReviewGrade,
  type ReviewState,
} from './spacedRepetition'
import {
  DEFAULT_NUDGE_PREFERENCES,
  activeSlot,
  localClock,
  normalizeSlots,
  planStudyNudge,
  type StudyNudgeChannel,
  type StudyNudgePreferences,
} from './nudgePlanner'

export type Db = any

/** Page size for owner reads; PostgREST caps responses at 1,000 rows. */
export const PAGE_SIZE = 500
const IN_BATCH = 100
const CANDIDATE_PAGE = 1000

export class StudyDeckError extends Error {
  constructor(readonly code: 'STUDY_NOTE_NOT_FOUND' | 'STUDY_CARD_INVALID' | 'STUDY_STORAGE_FAILED', message: string) {
    super(message)
    this.name = 'StudyDeckError'
  }
}

function storageFailure(action: string, error: { message?: string } | null): never {
  throw new StudyDeckError('STUDY_STORAGE_FAILED', `Could not ${action}: ${error?.message ?? 'unknown error'}`)
}

type ReviewRow = {
  card_key: string
  note_id: string
  ease: number | string
  interval_days: number
  repetitions: number
  lapses: number
  due_at: string
  last_reviewed_at: string | null
}

function stateFromRow(row: ReviewRow): ReviewState {
  return {
    ease: Number(row.ease),
    intervalDays: row.interval_days,
    repetitions: row.repetitions,
    lapses: row.lapses,
    dueAt: row.due_at,
    lastReviewedAt: row.last_reviewed_at,
  }
}

/**
 * Every live note the owner has, paged with a stable order so a capped
 * response never silently drops older notes (or their overdue cards).
 */
type OwnerNoteRow = FlashcardSourceNote & { meeting_id?: string | null; occurred_at?: string | null }

export type MeetingCardsMissing = (meetingIds: string[]) => void

export async function loadOwnerNotes(db: Db, userId: string, pageSize = PAGE_SIZE, onMissingMeetingCards?: MeetingCardsMissing): Promise<FlashcardSourceNote[]> {
  let rows: OwnerNoteRow[]
  try {
    rows = await selectAll<OwnerNoteRow>((from, to) => db
      .from('notes')
      .select('id,title,course_name,content_markdown,plain_text,meeting_id,occurred_at')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .is('archived_at', null)
      .order('sort_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to), pageSize)
  } catch (error) {
    storageFailure('load notes for study', error as { message?: string })
  }
  return prepareMeetingNotes(db, userId, rows, onMissingMeetingCards)
}

/**
 * Meeting notes get two things here, both best effort (a failed lookup keeps
 * the note as it is):
 * - STD-009: the short cards an AI wrote for the meeting, when it has any.
 * - STD-008: notes titled like "Meeting — 11/3/2026" get a card label from the
 *   calendar event running when the meeting started, else the AI's topic, else
 *   the summary headline, else the course.
 */
export async function prepareMeetingNotes(db: Db, userId: string, notes: OwnerNoteRow[], onMissing?: MeetingCardsMissing): Promise<FlashcardSourceNote[]> {
  const meetingNotes = notes.filter((note) => note.meeting_id)
  if (meetingNotes.length === 0) return notes
  const aiCards = new Map<string, { topic: string | null; cards: MeetingStudyCard[] }>()
  const meetingIds = [...new Set(meetingNotes.map((note) => note.meeting_id as string))]
  let complete = true
  try {
    for (const ids of inBatches(meetingIds)) {
      const { data, error } = await db.from('meeting_study_cards').select('meeting_id,topic,cards').eq('user_id', userId).in('meeting_id', ids)
      if (error) { complete = false; break }
      for (const row of data ?? []) aiCards.set(row.meeting_id, { topic: typeof row.topic === 'string' ? row.topic : null, cards: readStoredMeetingCards(row.cards) })
    }
  } catch {
    // Before the migration runs, or on a failed read: rule-based cards only.
    complete = false
  }
  // STD-009: meetings summarized before AI cards existed get them on a later load.
  if (complete && onMissing) {
    const missing = meetingIds.filter((id) => !aiCards.has(id))
    if (missing.length > 0) onMissing(missing)
  }
  const withCards = notes.map((note) => {
    const cards = note.meeting_id ? aiCards.get(note.meeting_id)?.cards : undefined
    return cards && cards.length > 0 ? { ...note, aiCards: cards } : note
  })
  return labelPlaceholderNotes(db, userId, withCards, (meetingId) => aiCards.get(meetingId)?.topic ?? null)
}

async function labelPlaceholderNotes(
  db: Db,
  userId: string,
  notes: OwnerNoteRow[],
  topicFor: (meetingId: string) => string | null,
): Promise<FlashcardSourceNote[]> {
  const placeholders = notes.filter((note) => note.meeting_id && isPlaceholderTitle(note.title))
  if (placeholders.length === 0) return notes
  try {
    const meetingIds = [...new Set(placeholders.map((note) => note.meeting_id as string))]
    const sessions = new Map<string, string>()
    const headlines = new Map<string, string>()
    for (const ids of inBatches(meetingIds)) {
      const [sessionRows, summaryRows] = await Promise.all([
        db.from('meeting_sessions').select('id,started_at').eq('user_id', userId).in('id', ids),
        db.from('meeting_summaries').select('meeting_id,headline,updated_at').eq('user_id', userId).in('meeting_id', ids).order('updated_at', { ascending: false }),
      ])
      for (const row of sessionRows.data ?? []) if (row.started_at) sessions.set(row.id, row.started_at)
      for (const row of summaryRows.data ?? []) if (row.headline && !headlines.has(row.meeting_id)) headlines.set(row.meeting_id, row.headline)
    }
    const starts = [...sessions.values()].map((iso) => Date.parse(iso)).filter(Number.isFinite)
    let events: CalendarSpan[] = []
    if (starts.length > 0) {
      const from = new Date(Math.min(...starts) - 12 * 3_600_000).toISOString()
      const to = new Date(Math.max(...starts) + 3_600_000).toISOString()
      const read = (table: 'user_events' | 'external_events') => selectAll<{ title: string; start_time: string; end_time: string; all_day: boolean }>((a, b) => db
        .from(table).select('id,title,start_time,end_time,all_day').eq('user_id', userId)
        .gte('end_time', from).lte('start_time', to).order('start_time', { ascending: true }).order('id', { ascending: true })
        .range(a, b), PAGE_SIZE).catch(() => [])
      const [own, external] = await Promise.all([read('user_events'), read('external_events')])
      events = [...own, ...external].map((row) => ({ title: row.title, start: row.start_time, end: row.end_time, allDay: row.all_day }))
    }
    return notes.map((note) => {
      if (!note.meeting_id || !isPlaceholderTitle(note.title)) return note
      const startedAt = sessions.get(note.meeting_id) ?? note.occurred_at ?? null
      const label = cardSourceLabel({
        noteTitle: note.title,
        eventTitle: eventAt(events, startedAt)?.title ?? null,
        topic: topicFor(note.meeting_id),
        headline: headlines.get(note.meeting_id) ?? null,
        courseName: note.course_name ?? null,
        occurredAt: startedAt,
      })
      return { ...note, label }
    })
  } catch {
    return notes
  }
}

/** The owner's whole review history, paged: a missing row would read as a new card. */
export async function loadReviewStates(db: Db, userId: string, pageSize = PAGE_SIZE): Promise<Map<string, ReviewState>> {
  try {
    const rows = await selectAll<ReviewRow>((from, to) => db
      .from('study_card_reviews')
      .select('card_key,note_id,ease,interval_days,repetitions,lapses,due_at,last_reviewed_at')
      .eq('user_id', userId)
      .order('card_key', { ascending: true })
      .range(from, to), pageSize)
    return new Map(rows.map((row) => [row.card_key, stateFromRow(row)]))
  } catch (error) {
    storageFailure('load review history', error as { message?: string })
  }
}

export type StudyCardView = Flashcard & {
  status: QueuedCard<Flashcard>['status']
  due_at: string | null
  interval_days: number | null
  repetitions: number
}

function toView(entry: QueuedCard<Flashcard>): StudyCardView {
  return {
    ...entry.card,
    status: entry.status,
    due_at: entry.state?.dueAt ?? null,
    interval_days: entry.state?.intervalDays ?? null,
    repetitions: entry.state?.repetitions ?? 0,
  }
}

export type StudyDeck = {
  mode: 'due' | 'search' | 'all'
  query: string | null
  cards: StudyCardView[]
  due_count: number
  new_count: number
  total_cards: number
}

/**
 * A note's cards. A meeting note with AI cards (STD-009) studies those, but
 * any rule-based card from it that already has a review (graded before the AI
 * cards landed) stays in the deck, so a saved grade is never orphaned.
 */
function notesCards(note: FlashcardSourceNote, states: Map<string, ReviewState>): Flashcard[] {
  const cards = deriveNoteFlashcards(note)
  if (!note.aiCards || note.aiCards.length === 0) return cards
  // An AI card wins a shared key, so a grade given to it always shows its own
  // answer. Every reviewed prompt (rule cards with other prompts, then reviewed
  // AI cards) is placed before unreviewed AI cards fill the note's 40 slots.
  const aiKeys = new Set(cards.map((card) => card.key))
  const reviewedRules = deriveNoteFlashcards({ ...note, aiCards: null }).filter((card) => states.has(card.key) && !aiKeys.has(card.key))
  const reviewedAi = cards.filter((card) => states.has(card.key))
  const unreviewedAi = cards.filter((card) => !states.has(card.key))
  return [...reviewedRules, ...reviewedAi, ...unreviewedAi].slice(0, MAX_CARDS_PER_NOTE)
}

export async function getStudyDeck({
  db,
  userId,
  query,
  mode,
  limit = 50,
  now = new Date(),
  onMissingMeetingCards,
}: {
  db: Db
  userId: string
  query?: string | null
  mode?: 'due' | 'all'
  limit?: number
  now?: Date
  /** STD-009: told which meeting notes have no AI cards yet, so the caller can backfill a few. */
  onMissingMeetingCards?: MeetingCardsMissing
}): Promise<StudyDeck> {
  const [notes, states] = await Promise.all([loadOwnerNotes(db, userId, PAGE_SIZE, onMissingMeetingCards), loadReviewStates(db, userId)])
  const cards = notes.flatMap((note) => notesCards(note, states))
  const counts = buildStudyQueue({ cards, states, now })
  const q = query?.trim() || null

  let entries: QueuedCard<Flashcard>[]
  let resolvedMode: StudyDeck['mode']
  if (q) {
    entries = withReviewStatus(searchFlashcards(cards, q), states, now)
    resolvedMode = 'search'
  } else if (mode === 'all') {
    entries = withReviewStatus(cards, states, now)
    resolvedMode = 'all'
  } else {
    entries = counts.queue
    resolvedMode = 'due'
  }

  return {
    mode: resolvedMode,
    query: q,
    cards: entries.slice(0, limit).map(toView),
    due_count: counts.dueCount,
    new_count: counts.newCount,
    total_cards: cards.length,
  }
}

export async function recordReview({
  db,
  userId,
  noteId,
  cardKey,
  grade,
  now = new Date(),
}: {
  db: Db
  userId: string
  noteId: string
  cardKey: string
  grade: ReviewGrade
  now?: Date
}): Promise<{ card_key: string; status: 'due' | 'scheduled'; due_at: string; interval_days: number; repetitions: number; ease: number }> {
  if (!cardKey.startsWith(`n:${noteId}:`)) {
    throw new StudyDeckError('STUDY_CARD_INVALID', 'This card does not belong to that note.')
  }
  const { data: note, error: noteError } = await db
    .from('notes')
    .select('id')
    .eq('id', noteId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle()
  if (noteError) storageFailure('check the note', noteError)
  if (!note) throw new StudyDeckError('STUDY_NOTE_NOT_FOUND', 'Note not found.')

  const { data: previousRow, error: previousError } = await db
    .from('study_card_reviews')
    .select('card_key,note_id,ease,interval_days,repetitions,lapses,due_at,last_reviewed_at')
    .eq('user_id', userId)
    .eq('card_key', cardKey)
    .maybeSingle()
  if (previousError) storageFailure('load the card history', previousError)

  const next = nextReviewState(previousRow ? stateFromRow(previousRow as ReviewRow) : null, grade, now)
  const { error } = await db.from('study_card_reviews').upsert({
    user_id: userId,
    card_key: cardKey,
    note_id: noteId,
    ease: next.ease,
    interval_days: next.intervalDays,
    repetitions: next.repetitions,
    lapses: next.lapses,
    due_at: next.dueAt,
    last_reviewed_at: next.lastReviewedAt,
    last_grade: grade,
    updated_at: now.toISOString(),
  }, { onConflict: 'user_id,card_key' })
  if (error) storageFailure('save the review', error)

  return {
    card_key: cardKey,
    status: Date.parse(next.dueAt) <= now.getTime() ? 'due' : 'scheduled',
    due_at: next.dueAt,
    interval_days: next.intervalDays,
    repetitions: next.repetitions,
    ease: next.ease,
  }
}

type PreferenceRow = { user_id: string; enabled: boolean | null; slots: string[] | null }

function preferencesFromRow(row: PreferenceRow | null | undefined): StudyNudgePreferences {
  if (!row) return { ...DEFAULT_NUDGE_PREFERENCES, slots: [...DEFAULT_NUDGE_PREFERENCES.slots] }
  return { enabled: row.enabled !== false, slots: normalizeSlots(row.slots) }
}

export async function getNudgePreferences(db: Db, userId: string): Promise<StudyNudgePreferences> {
  const { data, error } = await db
    .from('study_nudge_preferences')
    .select('user_id,enabled,slots')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) storageFailure('load study reminder settings', error)
  return preferencesFromRow(data as PreferenceRow | null)
}

export async function saveNudgePreferences(
  db: Db,
  userId: string,
  patch: Partial<StudyNudgePreferences>,
  now = new Date(),
): Promise<StudyNudgePreferences> {
  const current = await getNudgePreferences(db, userId)
  const next: StudyNudgePreferences = {
    enabled: patch.enabled ?? current.enabled,
    slots: patch.slots ? normalizeSlots(patch.slots) : current.slots,
  }
  const { error } = await db.from('study_nudge_preferences').upsert({
    user_id: userId,
    enabled: next.enabled,
    slots: next.slots,
    updated_at: now.toISOString(),
  }, { onConflict: 'user_id' })
  if (error) storageFailure('save study reminder settings', error)
  return next
}

function inBatches<T>(items: T[], size = IN_BATCH): T[][] {
  const batches: T[][] = []
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size))
  return batches
}

export type StudyNudgeSweepSummary = {
  candidates: number
  in_slot: number
  planned: number
  enqueued: number
  skipped_no_cards: number
  failed: number
}

/**
 * Every owner with a live note or a review, as distinct ids from the
 * `study_nudge_candidates` RPC, keyset-paged by user id so no owner is ever
 * crowded out by owners with more notes.
 */
export async function listNudgeCandidates(db: Db, pageSize = CANDIDATE_PAGE): Promise<string[]> {
  const ids: string[] = []
  let after: string | null = null
  for (;;) {
    const { data, error } = await db.rpc('study_nudge_candidates', { p_after: after, p_limit: pageSize })
    if (error) storageFailure('list study nudge candidates', error)
    const page = ((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id).filter(Boolean)
    if (page.length === 0) return ids
    ids.push(...page)
    after = page[page.length - 1]
  }
}

/**
 * STD-004 hourly sweep. Candidates are all owners with notes or reviews;
 * only those whose local time is inside one of their slots have their deck
 * loaded. Rows are idempotent per user, slot date, slot and channel, so a
 * re-run in the same hour enqueues nothing new.
 */
export async function runStudyNudgeSweep({
  db,
  now = new Date(),
}: {
  db: Db
  now?: Date
}): Promise<StudyNudgeSweepSummary> {
  const summary: StudyNudgeSweepSummary = { candidates: 0, in_slot: 0, planned: 0, enqueued: 0, skipped_no_cards: 0, failed: 0 }

  const userIds = await listNudgeCandidates(db)
  summary.candidates = userIds.length

  const preferences = new Map<string, StudyNudgePreferences>()
  const timezones = new Map<string, string | null>()
  for (const batch of inBatches(userIds)) {
    const [{ data: prefRows, error: prefError }, { data: settingRows, error: settingError }] = await Promise.all([
      db.from('study_nudge_preferences').select('user_id,enabled,slots').in('user_id', batch),
      db.from('user_settings').select('user_id,timezone').in('user_id', batch),
    ])
    if (prefError) storageFailure('load study reminder settings', prefError)
    if (settingError) storageFailure('load time zones', settingError)
    for (const row of (prefRows ?? []) as PreferenceRow[]) preferences.set(row.user_id, preferencesFromRow(row))
    for (const row of (settingRows ?? []) as Array<{ user_id: string; timezone: string | null }>) timezones.set(row.user_id, row.timezone)
  }

  for (const userId of userIds) {
    const prefs = preferences.get(userId) ?? preferencesFromRow(null)
    const timezone = timezones.get(userId) ?? null
    if (!prefs.enabled || !activeSlot(prefs.slots, localClock(now, timezone))) continue
    summary.in_slot += 1
    try {
      const deck = await getStudyDeck({ db, userId, now, limit: 1 })
      const card = deck.cards[0] ?? null
      const plan = planStudyNudge({
        userId,
        now,
        timezone,
        preferences: prefs,
        dueCount: deck.due_count,
        newCount: deck.new_count,
        card,
      })
      if (!plan || !card) {
        summary.skipped_no_cards += 1
        continue
      }
      summary.planned += 1
      const channels: StudyNudgeChannel[] = ['in_app', 'push']
      const rows = channels.map((channel) => ({
        user_id: userId,
        entity_type: 'study_card',
        entity_id: card.noteId,
        channel,
        title: plan.title,
        body: plan.body,
        payload: plan.payload,
        scheduled_for: now.toISOString(),
        next_attempt_at: now.toISOString(),
        expires_at: plan.expiresAt,
        status: 'pending',
        idempotency_key: plan.idempotencyKey(channel),
      }))
      const { error } = await db
        .from('notification_queue')
        .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
      summary.enqueued += rows.length
    } catch (error) {
      summary.failed += 1
      console.error('[study.nudge.failed]', { userId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return summary
}
