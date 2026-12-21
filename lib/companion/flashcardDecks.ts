import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { type NoteDocument, type NoteDocumentNode } from '@/lib/notes/document'
import { createNoteSchema, patchNoteSchema } from '@/lib/notes/schema'
import { createCanonicalNote, findByExternalSource, getCanonicalNote, NotesServiceError, patchCanonicalNote, type NoteRow } from '@/lib/notes/service'

const DECK_TAG = 'flashcards'
const DECK_SOURCE_PREFIX = 'companion-deck:'
const PAGE_SIZE = 100

const singleLine = (max: number) => z.string().trim().min(1).max(max).transform((value) => value.replace(/\s+/g, ' '))
const cardSchema = z.object({
  q: singleLine(240),
  a: singleLine(600),
  source: singleLine(500).optional(),
  topic: singleLine(120).optional(),
}).strict()

export const sendFlashcardsSchema = z.object({
  title: singleLine(300),
  course: singleLine(200).optional(),
  cards: z.array(cardSchema).min(1).max(200),
  open_on_companion: z.boolean().optional(),
}).strict()

type Flashcard = z.output<typeof cardSchema>
export type CompanionDeckSummary = { id: string; title: string; course: string | null }
export type CompanionFlashcard = Flashcard & { id: string }
export type CompanionDeck = CompanionDeckSummary & { cards: CompanionFlashcard[] }

function deckSummary(note: Pick<NoteRow, 'id' | 'title' | 'course_name'>): CompanionDeckSummary {
  return { id: note.id, title: note.title, course: note.course_name }
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url')
}

export function deckNoteDocument(cards: Flashcard[]): NoteDocument {
  return {
    type: 'doc',
    content: cards.map(({ q, a, topic, source }) => {
      const lines = [...(topic ? ['Topic: ' + topic] : []), ...(source ? ['Source: ' + source] : []), 'Q: ' + q, 'A: ' + a]
      const content: NoteDocumentNode[] = lines.flatMap((line, index): NoteDocumentNode[] =>
        index ? [{ type: 'hardBreak' }, { type: 'text', text: line }] : [{ type: 'text', text: line }])
      return { type: 'paragraph', content }
    }),
  }
}

/** Read Q/A pairs from the current note body so edits in Notes are reflected in the robot. */
export function cardsFromDeckNote(plainText: string): CompanionFlashcard[] {
  const cards: CompanionFlashcard[] = []
  const counts = new Map<string, number>()
  let q: string | undefined
  let source: string | undefined
  let topic: string | undefined
  for (const line of plainText.split('\n')) {
    const field = /^\s*(Q|A|Source|Topic):\s*(\S.*)$/i.exec(line)
    if (!field) continue
    const value = field[2].trim()
    switch (field[1].toLowerCase()) {
      case 'topic': topic = value; break
      case 'source': source = value; break
      case 'q': q = value; break
      case 'a': {
        if (!q) break
        const key = digest([q, value, topic ?? null])
        const occurrence = (counts.get(key) ?? 0) + 1
        counts.set(key, occurrence)
        cards.push({ id: key + '.' + occurrence, q, a: value, ...(source ? { source } : {}), ...(topic ? { topic } : {}) })
        q = source = topic = undefined
        break
      }
    }
    if (cards.length === 200) break
  }
  return cards
}

export async function saveCompanionDeck(db: any, userId: string, input: z.output<typeof sendFlashcardsSchema>) {
  const course = input.course ?? null
  const externalId = DECK_SOURCE_PREFIX + digest([input.title.toLowerCase(), course?.toLowerCase() ?? null])
  const sourceProvider = 'scholarcal'
  const content = deckNoteDocument(input.cards)
  const openRequest = input.open_on_companion
    ? { companion_open_at: new Date().toISOString(), companion_open_id: randomUUID() }
    : undefined
  let note = await findByExternalSource(db, userId, sourceProvider, externalId)
  if (!note) {
    const result = await createCanonicalNote({
      db, userId,
      input: createNoteSchema.parse({
        title: input.title, course_name: course, tags: [DECK_TAG], content_json: content,
        source_provider: sourceProvider, source_external_id: externalId, source_metadata: openRequest,
      }),
    })
    if (!result.idempotent) return { deck: deckSummary(result.note), created: true }
    note = result.note
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await patchCanonicalNote({
        db, userId, noteId: note.id, sourceMetadata: openRequest,
        input: patchNoteSchema.parse({
          expected_version: note.version, title: input.title, course_name: course, archived_at: null,
          tags: [...new Set([DECK_TAG, ...note.tags])].slice(0, 50), content_json: content,
        }),
      })
      return { deck: deckSummary(result.note), created: false }
    } catch (error) {
      if (!(error instanceof NotesServiceError) || error.code !== 'NOTE_VERSION_CONFLICT' || attempt >= 2) throw error
      note = await getCanonicalNote({ db, userId, noteId: note.id })
    }
  }
}

function activeDeckNotes(db: any, userId: string, columns: string) {
  return db.from('notes').select(columns).eq('user_id', userId)
    .contains('tags', [DECK_TAG]).is('deleted_at', null).is('archived_at', null)
}

export async function listCompanionDecks(db: any, userId: string, after?: string) {
  let query = activeDeckNotes(db, userId, 'id,title,course_name').order('id').limit(PAGE_SIZE + 1)
  if (after) query = query.gt('id', after)
  const { data, error } = await query
  if (error) throw new NotesServiceError('NOTE_STORAGE_FAILED', 'Could not list flashcard decks')
  const rows = data as Array<Pick<NoteRow, 'id' | 'title' | 'course_name'>>
  return { decks: rows.slice(0, PAGE_SIZE).map(deckSummary), next: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1].id : null }
}

export async function readCompanionDeck(db: any, userId: string, id: string): Promise<CompanionDeck> {
  const { data, error } = await activeDeckNotes(db, userId, 'id,title,course_name,plain_text').eq('id', id).maybeSingle()
  if (error) throw new NotesServiceError('NOTE_STORAGE_FAILED', 'Could not load flashcard deck')
  if (!data) throw new NotesServiceError('NOTE_NOT_FOUND', 'Flashcard deck not found')
  return { ...deckSummary(data), cards: cardsFromDeckNote(data.plain_text ?? '') }
}

export async function deckOpenReminders(db: any, userId: string, now: number) {
  const { data, error } = await activeDeckNotes(db, userId, 'id,title,source_metadata')
    .eq('source_provider', 'scholarcal')
    .like('source_external_id', DECK_SOURCE_PREFIX + '%')
    .gte('source_metadata->>companion_open_at', new Date(now - 5 * 60_000).toISOString())
    .order('updated_at', { ascending: false })
    .limit(25)
  if (error) return []
  const notes = data as Array<Pick<NoteRow, 'id' | 'title' | 'source_metadata'>>
  return notes.flatMap((note) => {
    const { companion_open_id: marker, companion_open_at: date } = note.source_metadata
    const starts = typeof date === 'string' ? Date.parse(date) : NaN
    if (typeof marker !== 'string' || !Number.isFinite(starts)) return []
    return [{
      id: 'deck:' + marker,
      text: 'New deck: ' + note.title,
      card: { kind: 'deck' as const, id: note.id, title: note.title, starts },
    }]
  })
}
