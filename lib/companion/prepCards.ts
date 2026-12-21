/**
 * CMP-010 prep cards: which upcoming events get them, what the search looks
 * for, and how the model's cards are checked. Pure and client-safe; the server
 * orchestration lives in prepService.ts.
 */

export type PrepEvent = {
  id: string
  title: string
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
  status?: string | null
  tags?: string[] | null
  description?: string | null
  source_type_label?: string | null
  course_context_code?: string | null
  course_name?: string | null
  conference_link?: string | null
  attendees?: string[] | null
}

export type PrepKind = 'exam' | 'meeting' | 'class'

const EXAM = /\b(exam|quiz|midterm|mid-term|final|finals|test)\b/i
const MEETING = /\b(meeting|1:1|1-on-1|one-on-one|sync|standup|stand-up|office hours|interview|advising|call with|check-in|coffee with)\b/i
const WITH_PERSON = /\bwith [A-Z][a-z]+/
const CLASS = /\b(class|lecture|lab|seminar|recitation|discussion|tutorial|course)\b/i
const COURSE_CODE = /\b[A-Z]{3}\s?\d{4}[A-Z]?\b/
/** Personal and admin blocks are never prepped, whatever their wording. */
const SKIP = /^(agent|biz|mode|focus|break|lunch|dinner|sleep|gym|commute|travel)\b[:\s]/i

export function prepKind(event: PrepEvent): PrepKind | null {
  const title = event.title ?? ''
  if (!title.trim() || SKIP.test(title)) return null
  if (EXAM.test(title)) return 'exam'
  if ((event.attendees?.length ?? 0) > 0 || event.conference_link || MEETING.test(title) || WITH_PERSON.test(title)) return 'meeting'
  const tags = (event.tags ?? []).join(' ')
  if (CLASS.test(title) || COURSE_CODE.test(title) || event.course_context_code || /class|course|lecture/i.test(tags)) return 'class'
  return null
}

const PRIORITY: Record<PrepKind, number> = { exam: 3, meeting: 2, class: 1 }

const live = (event: PrepEvent) => !event.all_day && !['cancelled', 'canceled'].includes(event.status ?? '')

/** Same title (ignoring case and spacing) at the same start: an imported duplicate. */
export function dedupeKey(event: Pick<PrepEvent, 'title' | 'start_time'>): string {
  return event.title.toLowerCase().replace(/\s+/g, ' ').trim() + '|' + Date.parse(event.start_time)
}

/**
 * Timed events starting within the horizon that are worth preparing for:
 * exams first, then meetings, then classes, soonest first within a kind.
 */
export function selectPrepEvents<T extends PrepEvent>(events: T[], now: number, horizonMs = 24 * 3600_000, limit = 3) {
  const seen = new Set<string>()
  const picked: Array<{ event: T; kind: PrepKind }> = []
  for (const event of events) {
    const start = Date.parse(event.start_time)
    if (!live(event) || !Number.isFinite(start) || start <= now || start > now + horizonMs) continue
    const kind = prepKind(event)
    if (!kind) continue
    const key = dedupeKey(event)
    if (seen.has(key)) continue
    seen.add(key)
    picked.push({ event, kind })
  }
  picked.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || Date.parse(a.event.start_time) - Date.parse(b.event.start_time))
  return picked.slice(0, limit)
}

/** Search text: the title without Canvas section noise, plus course and people. */
export function prepQuery(event: PrepEvent): string {
  const title = event.title.replace(/\[[^\]]*\]/g, ' ').replace(/\((tentative|optional)\)/gi, ' ').replace(/\s+/g, ' ').trim()
  const code = event.course_context_code || event.title.match(COURSE_CODE)?.[0] || ''
  const parts = [title, code && !title.includes(code) ? code : '', event.course_name ?? '', ...(event.attendees ?? []).slice(0, 5)]
  return parts.filter(Boolean).join(' ').slice(0, 300)
}

/** The bubble shown 30–60 minutes before an event that has cards. */
export const PREP_NUDGE_WINDOW = { fromMs: 30 * 60_000, toMs: 60 * 60_000 }

export function prepNudgeText(event: Pick<PrepEvent, 'title' | 'start_time'>, kind: PrepKind, cards: number, now: number): string {
  const minutes = Math.max(1, Math.round((Date.parse(event.start_time) - now) / 60_000))
  const name = kind === 'exam' ? 'Exam' : event.title.length > 40 ? event.title.slice(0, 39) + '…' : event.title
  return `${name} in ${minutes} min — ${cards} quick ${cards === 1 ? 'card' : 'cards'}`
}

export function inPrepNudgeWindow(start: number, now: number): boolean {
  const until = start - now
  return until >= PREP_NUDGE_WINDOW.fromMs && until <= PREP_NUDGE_WINDOW.toMs
}

// ---------------------------------------------------------------------------
// Cards

export const PREP_CARD_MAX_CHARS = 140
export const PREP_CARD_LIMIT = 4

export type PrepSource = { ref: string; type: string; id: string; title: string; text: string; href: string | null }
export type PrepCard = { front: string; back: string; source: { ref: string; type: string; id: string; title: string; href: string | null } }

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '') + '…'
}

const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []))

/**
 * Keeps model cards that cite a known source and are grounded in it: the
 * answer must share a word of four or more letters with that source's text,
 * which drops cards that only restate the event or invent content. Each card
 * is at most 140 characters (front and back together).
 */
export function validatePrepCards(raw: unknown, sources: PrepSource[]): PrepCard[] {
  const list = Array.isArray((raw as { cards?: unknown })?.cards) ? (raw as { cards: unknown[] }).cards : Array.isArray(raw) ? raw : []
  const byRef = new Map(sources.map((source) => [source.ref, source]))
  const cards: PrepCard[] = []
  const fronts = new Set<string>()
  for (const item of list) {
    if (cards.length >= PREP_CARD_LIMIT) break
    const record = (item ?? {}) as Record<string, unknown>
    const front = typeof record.front === 'string' ? record.front.replace(/\s+/g, ' ').trim() : ''
    const back = typeof record.back === 'string' ? record.back.replace(/\s+/g, ' ').trim() : ''
    const ref = typeof record.source === 'string' ? record.source.replace(/[[\]\s]/g, '') : ''
    const source = byRef.get(ref)
    if (!front || !back || !source || fronts.has(front.toLowerCase())) continue
    const sourceWords = words(source.text + ' ' + source.title)
    if (![...words(back)].some((word) => sourceWords.has(word))) continue
    const shortFront = clip(front, 60)
    fronts.add(front.toLowerCase())
    cards.push({
      front: shortFront,
      back: clip(back, PREP_CARD_MAX_CHARS - shortFront.length - 3),
      source: { ref: source.ref, type: source.type, id: source.id, title: source.title, href: source.href },
    })
  }
  return cards
}

export function prepPrompt(event: PrepEvent, kind: PrepKind, sources: PrepSource[]): { system: string; user: string } {
  const system = [
    'You write 2 to 4 flashcards that help a student walk into an event prepared.',
    'Use ONLY facts stated in the numbered notes. Never add facts, dates, names or advice that are not in them.',
    'Each card: "front" is a key term, question or person (max 8 words); "back" is a one-line answer from the notes (max 18 words).',
    'For a meeting with a person, a good card is front "Last time with <name>" and back what was agreed.',
    'Every card cites the one note it comes from as "source": "N1".',
    'If the notes are not about this event, return {"cards": []}.',
    'Answer with JSON only: {"cards": [{"front": string, "back": string, "source": "N1"}]}',
  ].join('\n')
  const header = `Event: ${event.title} (${kind}) at ${event.start_time}`
  const notes = sources.map((source) => `[${source.ref}] ${source.title}\n${source.text}`).join('\n\n')
  return { system, user: `${header}\n\nNotes:\n${notes}` }
}
