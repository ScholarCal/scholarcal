const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
}

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  'twenty-first': 21,
  'twenty-second': 22,
  'twenty-third': 23,
  'twenty-fourth': 24,
  'twenty-fifth': 25,
  'twenty-sixth': 26,
  'twenty-seventh': 27,
  'twenty-eighth': 28,
  'twenty-ninth': 29,
  thirtieth: 30,
  'thirty-first': 31,
}

const MONTH_PATTERN = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+([a-z-]+(?:\s+[a-z-]+)?)\b/gi
const NUMBER_PATTERN = Object.keys(NUMBER_WORDS)
  .sort((left, right) => right.length - left.length)
  .join('|')
const NUMBER_PHRASE_PATTERN = `(?:\\d{1,4}|${NUMBER_PATTERN})(?:[ -](?:${NUMBER_PATTERN}|\\d{1,4})){0,3}`
const TIME_WITH_MERIDIEM_PATTERN = new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s*(am|pm)\\b`, 'gi')
const MILITARY_TIME_PATTERN = new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+hundred\\b`, 'gi')
const DURATION_HOURS_AND_MINUTES_PATTERN = new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+hours?\\s+and\\s+(${NUMBER_PHRASE_PATTERN})\\s+minutes?\\b`, 'gi')
const DURATION_HOURS_PATTERN = new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+hours?\\b`, 'gi')
const DURATION_MINUTES_PATTERN = new RegExp(`\\b(${NUMBER_PHRASE_PATTERN})\\s+minutes?\\b`, 'gi')

export type NormalizedVoiceTranscript = {
  raw: string
  normalized: string
  changed: boolean
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function sentenceCase(value: string): string {
  if (!value) return ''
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function parseSimpleNumberPhrase(phrase: string): number | null {
  const normalized = phrase
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/\band\b/g, ' ')
    .trim()

  if (!normalized) return null
  if (/^\d+$/.test(normalized)) return Number(normalized)

  const tokens = normalized.split(/\s+/)
  let total = 0

  for (const token of tokens) {
    const value = NUMBER_WORDS[token]
    if (typeof value !== 'number') {
      return null
    }
    total += value
  }

  return total
}

function parseOrdinalPhrase(phrase: string): number | null {
  const normalized = phrase.toLowerCase().trim().replace(/\s+/g, '-')
  if (!normalized) return null
  if (/^\d+$/.test(normalized)) return Number(normalized)
  return ORDINAL_WORDS[normalized] ?? null
}

function parseMinutePhrase(phrase: string): number | null {
  const normalized = phrase.toLowerCase().trim()
  if (!normalized) return 0

  if (/^\d{1,2}$/.test(normalized)) {
    return Number(normalized)
  }

  const tokens = normalized.replace(/-/g, ' ').split(/\s+/)
  if (tokens.length === 2 && (tokens[0] === 'oh' || tokens[0] === 'zero')) {
    const tail = parseSimpleNumberPhrase(tokens[1])
    return tail
  }

  return parseSimpleNumberPhrase(normalized)
}

function parseTimePhrase(phrase: string): { hour: number; minute: number } | null {
  const normalized = phrase.toLowerCase().trim()
  if (!normalized) return null

  const digitsMatch = normalized.match(/^(\d{1,2})(?::(\d{2}))?$/)
  if (digitsMatch) {
    return {
      hour: Number(digitsMatch[1]),
      minute: digitsMatch[2] ? Number(digitsMatch[2]) : 0,
    }
  }

  const compactDigits = normalized.match(/^\d{3,4}$/)
  if (compactDigits) {
    const raw = compactDigits[0]
    const hourDigits = raw.length === 3 ? raw.slice(0, 1) : raw.slice(0, 2)
    const minuteDigits = raw.slice(-2)
    return {
      hour: Number(hourDigits),
      minute: Number(minuteDigits),
    }
  }

  const tokens = normalized.replace(/-/g, ' ').split(/\s+/)
  if (tokens.length === 2 && tokens[1] === 'hundred') {
    const hour = parseSimpleNumberPhrase(tokens[0])
    if (hour === null) return null
    return { hour, minute: 0 }
  }

  const hour = parseSimpleNumberPhrase(tokens[0])
  if (hour === null) return null

  if (tokens.length === 1) {
    return { hour, minute: 0 }
  }

  const minute = parseMinutePhrase(tokens.slice(1).join(' '))
  if (minute === null) return null
  return { hour, minute }
}

function formatHourMinute(hour: number, minute: number): string {
  if (minute === 0) return `${hour}`
  return `${hour}:${String(minute).padStart(2, '0')}`
}

function normalizeDictationPunctuation(value: string): string {
  return value
    .replace(/\bquestion mark\b/gi, '?')
    .replace(/\bexclamation (?:mark|point)\b/gi, '!')
    .replace(/\bcomma\b/gi, ',')
    .replace(/\bperiod\b/gi, '.')
    .replace(/\bnew line\b/gi, '; ')
}

function stripWakePhrase(value: string): string {
  return value.replace(/^(?:hey|hi|hello|okay|ok)\s+(?:scholar\s*cal|scholarcal|calendar)\b[\s,]*/i, '')
}

function normalizeNamedTimes(value: string): string {
  return value
    .replace(/\bmidnight\b/gi, '12 am')
    .replace(/\bnoon\b/gi, '12 pm')
}

function normalizeMeridiemSpacing(value: string): string {
  return value
    .replace(/\ba\.?\s*m\.?\b/gi, 'am')
    .replace(/\bp\.?\s*m\.?\b/gi, 'pm')
}

function normalizeMonthOrdinals(value: string): string {
  return value.replace(MONTH_PATTERN, (match, month: string, ordinalPhrase: string) => {
    const ordinal = parseOrdinalPhrase(ordinalPhrase)
    if (!ordinal) return match
    return `${month} ${ordinal}`
  })
}

function normalizeTimesWithMeridiem(value: string): string {
  return value.replace(TIME_WITH_MERIDIEM_PATTERN, (match, phrase: string, meridiem: string) => {
    const parsed = parseTimePhrase(phrase)
    if (!parsed) return match
    const formatted = formatHourMinute(parsed.hour, parsed.minute)
    return `${formatted} ${meridiem.toLowerCase()}`
  })
}

function normalizeMilitaryTimes(value: string): string {
  return value.replace(MILITARY_TIME_PATTERN, (match, phrase: string) => {
    const hour = parseSimpleNumberPhrase(phrase)
    if (hour === null) return match
    return `${hour}:00`
  })
}

function normalizeDurations(value: string): string {
  let output = value
    .replace(/\ban hour and a half\b/gi, '1.5 hours')
    .replace(/\ba half hour\b/gi, '30 minutes')
    .replace(/\bhalf an hour\b/gi, '30 minutes')

  output = output.replace(DURATION_HOURS_AND_MINUTES_PATTERN, (match, hourPhrase: string, minutePhrase: string) => {
    const hours = parseSimpleNumberPhrase(hourPhrase)
    const minutes = parseSimpleNumberPhrase(minutePhrase)
    if (hours === null || minutes === null) return match
    return `${hours} hour${hours === 1 ? '' : 's'} and ${minutes} minutes`
  })

  output = output.replace(DURATION_HOURS_PATTERN, (match, hourPhrase: string) => {
    const hours = parseSimpleNumberPhrase(hourPhrase)
    if (hours === null) return match
    return `${hours} hour${hours === 1 ? '' : 's'}`
  })

  output = output.replace(DURATION_MINUTES_PATTERN, (match, minutePhrase: string) => {
    const minutes = parseSimpleNumberPhrase(minutePhrase)
    if (minutes === null) return match
    return `${minutes} minutes`
  })

  return output
}

export function normalizeVoiceTranscript(input: string): NormalizedVoiceTranscript {
  const raw = collapseWhitespace(input)
  if (!raw) {
    return { raw, normalized: '', changed: false }
  }

  let normalized = raw
  normalized = stripWakePhrase(normalized)
  normalized = normalizeDictationPunctuation(normalized)
  normalized = normalizeMeridiemSpacing(normalized)
  normalized = normalizeNamedTimes(normalized)
  normalized = normalizeMonthOrdinals(normalized)
  normalized = normalizeTimesWithMeridiem(normalized)
  normalized = normalizeMilitaryTimes(normalized)
  normalized = normalizeDurations(normalized)
  normalized = collapseWhitespace(normalized)
  normalized = normalized.replace(/\s+([,.!?;:])/g, '$1')
  normalized = sentenceCase(normalized)

  return {
    raw,
    normalized,
    changed: normalized !== raw,
  }
}
