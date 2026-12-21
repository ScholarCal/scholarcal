/**
 * Who a meeting involved, worked out cheaply from data the meeting already
 * has (KNW-006): the session's participants, action-item owners, and person
 * names written in the summary, decisions and action items. No model call.
 *
 * Name extraction from prose is deliberately conservative: a capitalised run
 * of two or three words that are not calendar/structure words ("Isaac
 * Golden"), an honorific plus surname ("Dr. Golden"), or a single
 * capitalised word directly followed by a speech verb ("Golden suggested").
 * Lowercase phrases ("golden visa") never become people.
 */

export type MeetingParticipant = { name: string | null; email: string | null }

export type MeetingActionItemLite = {
  owner_name: string | null
  owner_email?: string | null
  task: string | null
  due_at?: string | null
  status?: string | null
}

const MAX_PEOPLE = 12

/** Capitalised words that start sentences or name things, not people. */
const NON_NAME_WORDS = new Set([
  // sentence starters / pronouns / determiners
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'they', 'we', 'he', 'she', 'it', 'i', 'you', 'our', 'their',
  'his', 'her', 'its', 'my', 'your', 'if', 'when', 'while', 'after', 'before', 'during', 'both', 'each', 'all', 'any',
  'some', 'no', 'not', 'and', 'or', 'but', 'so', 'then', 'also', 'next', 'last', 'first', 'second', 'third', 'one',
  'two', 'three', 'there', 'here', 'what', 'who', 'why', 'how', 'where', 'which', 'with', 'for', 'from', 'to', 'in',
  'on', 'at', 'by', 'of', 'as', 'is', 'are', 'was', 'were', 'be', 'will', 'should', 'can', 'may', 'must', 'do',
  'does', 'did', 'have', 'has', 'had', 'let', 'please', 'yes', 'ok', 'okay', 'thanks', 'thank', 'hi', 'hello',
  'per', 'via', 'about', 'overall', 'however', 'additionally', 'finally', 'meanwhile', 'otherwise',
  // calendar words
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'today', 'tomorrow', 'yesterday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november',
  'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'spring',
  'summer', 'fall', 'autumn', 'winter', 'week', 'month', 'year', 'am', 'pm',
  // summary structure
  'meeting', 'meetings', 'summary', 'key', 'points', 'point', 'decision', 'decisions', 'risk', 'risks', 'action',
  'actions', 'item', 'items', 'recommendation', 'recommendations', 'follow', 'up', 'steps', 'step', 'notes', 'note',
  'topic', 'topics', 'discussion', 'agenda', 'overview', 'outcome', 'outcomes', 'question', 'questions', 'answer',
  'owner', 'task', 'tasks', 'due', 'status', 'open', 'done', 'deadline', 'goal', 'goals', 'plan', 'plans',
  // organisations / places / products that show up capitalised
  'university', 'college', 'school', 'institute', 'department', 'program', 'programme', 'office', 'center',
  'centre', 'club', 'committee', 'board', 'team', 'group', 'company', 'inc', 'llc', 'ltd', 'corp', 'foundation',
  'visa', 'street', 'avenue', 'road', 'city', 'state', 'county', 'country', 'bridge', 'gate', 'building',
  'campus', 'course', 'class', 'lab', 'project', 'scholarship', 'internship', 'application',
  'google', 'zoom', 'canvas', 'microsoft', 'teams', 'slack', 'scholarcal', 'linkedin', 'gmail', 'outlook', 'ai',
  'api', 'ceo', 'cto', 'phd', 'mba', 'gpa', 'sat', 'act', 'usa', 'us', 'uk', 'eu', 'new', 'north', 'south', 'east',
  'west', 'united', 'states', 'american', 'english', 'math', 'science', 'history', 'computer', 'engineering',
])

const HONORIFICS = 'Dr|Prof|Professor|Mr|Mrs|Ms|Mx|Dean|Coach|Rev|Sir'
const SPEECH_VERBS = 'said|says|suggested|suggests|recommended|recommends|advised|advises|noted|mentioned|explained|emphasized|emphasised|encouraged|asked|agreed|shared|told|proposed|offered|stressed|warned|urged|pointed|argued|wants|wanted|thinks|thought|introduced'

const WORD = "[A-Z][a-z]+(?:['’-][A-Za-z]+)?"
const CAPITALISED_RUN = new RegExp(`\\b(${WORD}(?:\\s+${WORD}){1,2})\\b`, 'g')
const HONORIFIC_NAME = new RegExp(`\\b(?:${HONORIFICS})\\.?\\s+(${WORD}(?:\\s+${WORD})?)`, 'g')
const SPEAKER_NAME = new RegExp(`\\b(${WORD})\\s+(?:${SPEECH_VERBS})\\b`, 'g')

function isNameWord(word: string): boolean {
  return !NON_NAME_WORDS.has(word.toLowerCase().replace(/['’].*$/, ''))
}

function cleanName(raw: string): string {
  return raw.replace(/['’]s$/, '').replace(/\s+/g, ' ').trim()
}

/** Person names written in prose (summary, decisions, action items). */
export function extractPersonNames(text: string): string[] {
  const found: string[] = []
  // Markdown headings are structure ("## Key Points"), never people.
  const prose = text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
  for (const match of prose.matchAll(HONORIFIC_NAME)) {
    const name = cleanName(match[1])
    if (name.split(' ').every(isNameWord)) found.push(name)
  }
  for (const match of prose.matchAll(CAPITALISED_RUN)) {
    const words = cleanName(match[1]).split(' ')
    // Trim leading non-name words ("Then Isaac Golden" → "Isaac Golden").
    while (words.length && !isNameWord(words[0])) words.shift()
    if (words.length >= 2 && words.every(isNameWord)) found.push(words.join(' '))
  }
  for (const match of prose.matchAll(SPEAKER_NAME)) {
    const name = cleanName(match[1])
    if (isNameWord(name)) found.push(name)
  }
  return found
}

function normalizedKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Merge name sources, case-insensitively, dropping a single word that is
 * already part of a fuller name ("Golden" next to "Isaac Golden").
 */
export function mergePeople(...lists: Array<Array<string | null | undefined>>): string[] {
  const byKey = new Map<string, string>()
  for (const list of lists) {
    for (const raw of list) {
      const name = typeof raw === 'string' ? cleanName(raw) : ''
      if (!name || name.length > 80 || name.includes('@')) continue
      const key = normalizedKey(name)
      if (!byKey.has(key)) byKey.set(key, name)
    }
  }
  const names = [...byKey.values()]
  const multi = names.filter((name) => name.includes(' ')).map((name) => normalizedKey(name).split(' '))
  return names
    .filter((name) => name.includes(' ') || !multi.some((words) => words.includes(normalizedKey(name))))
    .slice(0, MAX_PEOPLE)
}

export function normalizeParticipants(value: unknown): MeetingParticipant[] {
  if (!Array.isArray(value)) return []
  const out: MeetingParticipant[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      const text = item.trim()
      if (text) out.push(text.includes('@') ? { name: null, email: text } : { name: text, email: null })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null
    const email = typeof record.email === 'string' && record.email.trim() ? record.email.trim() : null
    if (name || email) out.push({ name, email })
  }
  return out.slice(0, 50)
}

export function participantLabel(participant: MeetingParticipant): string {
  if (participant.name && participant.email) return `${participant.name} <${participant.email}>`
  return participant.name ?? participant.email ?? ''
}

/** The meeting's people: participants first, then action-item owners, then names in the summary. */
export function meetingPeople({
  participants,
  actionItems,
  summaryText,
}: {
  participants: MeetingParticipant[]
  actionItems: MeetingActionItemLite[]
  summaryText: string
}): string[] {
  const itemText = actionItems.map((item) => item.task ?? '').join('\n')
  return mergePeople(
    participants.map((participant) => participant.name),
    actionItems.map((item) => item.owner_name),
    extractPersonNames(`${summaryText}\n${itemText}`),
  )
}

/** Header lines naming who a meeting involved (empty when nobody is known). */
export function peopleHeaderLines(participants: MeetingParticipant[], people: string[]): string[] {
  const lines: string[] = []
  const labels = participants.map(participantLabel).filter(Boolean)
  if (labels.length) lines.push(`Participants: ${labels.join(', ')}`)
  const participantNames = new Set(participants.map((participant) => normalizedKey(participant.name ?? '')))
  const others = people.filter((name) => !participantNames.has(normalizedKey(name)))
  if (others.length) lines.push(`People: ${others.join(', ')}`)
  return lines
}
