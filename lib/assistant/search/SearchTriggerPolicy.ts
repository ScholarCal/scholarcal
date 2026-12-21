/**
 * Decides whether a turn may reach the web, and whether a plain answer is an
 * acceptable way to end it.
 *
 * Two deliberate limits on what this class does.
 *
 * Named external events without a supplied date or time force a lookup before
 * a write. The model decides whether other turns need external facts.
 *
 * It only vetoes turns that are plainly self-contained — a scheduling
 * imperative with no external-knowledge cue, like "schedule lunch tomorrow at
 * noon". That keeps search out of the ordinary path (the failure mode the user
 * cared about) without gambling on the harder judgement.
 *
 * Knows nothing about calendars, providers or models: it reads one message and
 * returns booleans.
 */

/** Asking about the world, rather than instructing. */
const QUESTION_OPENERS = [
  'when', 'what', 'where', 'who', 'which', 'why', 'how',
  'is', 'are', 'was', 'were', 'does', 'do', 'did', 'can', 'could', 'will', 'would',
]

/** Explicit requests to go and find out. */
const SEARCH_VERBS = [
  'search', 'look up', 'lookup', 'google', 'find out', 'check online', 'check the web',
]

/**
 * Phrases about facts that live outside the user's calendar. Not exhaustive and
 * not meant to be: this only widens what is permitted, so a miss falls back to
 * the model's own judgement rather than blocking anything.
 */
const EXTERNAL_FACT_CUES = [
  'release date', 'releases', 'comes out', 'coming out', 'out in theaters', 'premiere',
  'showtime', 'showtimes', 'box office',
  'next game', 'home game', 'away game', 'fixture', 'kickoff', 'tip off', 'tipoff',
  'schedule for', 'upcoming', 'season schedule', 'playing against', 'plays against',
  'flight', 'departs', 'arrives', 'layover', 'boarding',
  'opening hours', 'open until', 'closes at', 'hours for',
  'ticket', 'tickets', 'on sale',
  'train', 'trains', 'bus', 'buses', 'ferry', 'shuttle', 'transit',
  'timetable', 'station', 'depart', 'departure', 'departures',
]

/** Nouns that make a comparative about the person's own plans, not a timetable. */
const PRIVATE_PLAN_NOUNS = new Set([
  'time', 'times', 'slot', 'slots', 'meeting', 'call', 'lunch', 'dinner', 'breakfast',
  'coffee', 'session', 'appointment', 'date', 'day', 'option', 'options', 'start', 'block',
])

/** Verbs that mean "change my calendar". */
const SCHEDULING_VERBS = [
  'schedule', 'add', 'book', 'put', 'create', 'move', 'reschedule',
  'cancel', 'delete', 'remind', 'block off', 'set up',
]

/**
 * Whether a leading "Google" is a search command or a product name.
 * - "Please google …" is always a command.
 * - "Google <product>:" is a label ("Google Voice: what did we discuss…"),
 *   for any Google product, optionally followed by one more word
 *   ("Google Pixel Buds:").
 * - Without a colon, only names that are never ordinary search words mark a
 *   product ("Google Meet …", "Google Calendar isn't showing…"). Words like
 *   home, voice or maps stay commands ("Google home insurance quotes").
 * Anything else ambiguous stays with the model, which can still choose a lookup.
 */
const GOOGLE_DATA_PRODUCTS = [
  'meet', 'calendar', 'drive', 'docs', 'sheets', 'slides', 'forms', 'classroom',
  'gmail', 'workspace', 'keep',
]
const GOOGLE_LABEL_PRODUCTS = [
  ...GOOGLE_DATA_PRODUCTS,
  'doc', 'sheet', 'cal', 'chat', 'account', 'mail', 'tasks', 'contacts', 'photos',
  'voice', 'maps', 'home', 'nest', 'pixel', 'fit', 'wallet', 'pay', 'play', 'fi', 'one',
]
const GOOGLE_DATA_PRODUCT_PATTERN = GOOGLE_DATA_PRODUCTS.join('|')
const GOOGLE_LABEL_PATTERN = GOOGLE_LABEL_PRODUCTS.join('|')

const URL_PATTERN = /https?:\/\/\S+/i

/**
 * SRCH-013: the owner explicitly asked to go to the web ("search the web for…",
 * "google…", "browse…", "look up … online"). A search of their own data
 * ("search my notes", "look up my 3pm") is not a web request.
 */
const EXPLICIT_WEB_REQUEST = [
  /\b(?:search|look(?:\s|-)?up|google|browse|check|find|read)\b[^.?!]{0,80}\b(?:on|from|across)\s+(?:the\s+)?(?:web|internet)\b/,
  /\b(?:search|check|look(?:\s|-)?up|find out)\s+(?:it\s+|this\s+|that\s+)?online\b/,
  /\b(?:search|browse)\s+(?:the\s+)?(?:web|internet)\b/,
  /\b(?:web|internet|google)\s+search\b/,
  // "Google …" used as a verb means the web, even about the owner's own
  // things. A Google product name ("Google Meet: …", "Google Calendar isn't
  // showing …") is not a search instruction. A bare "look up …" is a web
  // request only when it is not about the owner's own things.
  /^please\s+google\b/,
  new RegExp(
    `^google\\b(?!\\s*[:,\\-])`
    + `(?!\\s+(?:${GOOGLE_LABEL_PATTERN})(?:\\s+[\\w-]+)?\\s*:)`
    + `(?!\\s+(?:${GOOGLE_DATA_PRODUCT_PATTERN})\\b)`,
  ),
  /^(?:please\s+)?(?:search for|search up|look up|browse)\b(?!.*\b(?:my|our|mine)\b)/,
  /\b(?:open|visit|read|check|look at|go to|summari[sz]e)\b[^.?!]{0,40}https?:\/\//,
]

function normalize(message: string): string {
  return message.toLowerCase().replace(/\s+/g, ' ').trim()
}

function containsAny(text: string, phrases: readonly string[]): boolean {
  return phrases.some((phrase) => text.includes(phrase))
}

/** Matches a word only on word boundaries, so "add" does not fire inside "address". */
function containsWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\b${escaped}\\b`).test(text)
}

export class SearchTriggerPolicy {
  /** External event names need a current source before they acquire a calendar date. */
  requiresLookupForScheduling(message: string): boolean {
    const text = normalize(message)
    if (!this.isSchedulingRequest(message)) return false
    const namesExternalEvent = /\b(?:avengers|doomsday|premiere|release date|showtime|fixture|kickoff)\b/.test(text)
      || /\bnext\s+.{2,40}\s+(?:game|match|concert)\b/.test(text)
      || /\b(?:movie|film|concert|game|match)\s+(?:for\s+)?[A-Z][\w'-]+/.test(message)
      || /\bflight\s+[a-z]{2}\s*\d{2,4}\b/.test(text)
    const hasUserDateOrTime = /\b(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|midnight|morning|afternoon|\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|\d{4}-\d{2}-\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2})\b/.test(text)
    return namesExternalEvent && !hasUserDateOrTime
  }

  /** True when the turn reads as a question rather than an instruction. */
  isQuestion(message: string): boolean {
    const text = normalize(message)
    if (!text) return false
    if (text.includes('?')) return true
    const firstWord = text.split(' ')[0]?.replace(/[^a-z]/g, '') ?? ''
    return QUESTION_OPENERS.includes(firstWord)
  }

  /** True when the turn mentions something the calendar cannot answer. */
  mentionsExternalFact(message: string): boolean {
    const text = normalize(message)
    return URL_PATTERN.test(message)
      || containsAny(text, SEARCH_VERBS)
      || containsAny(text, EXTERNAL_FACT_CUES)
  }

  /**
   * A follow-up QUESTION about a schedule/timetable fact must not be left to
   * the model's own judgement to decide whether it already knows the answer —
   * that is exactly the failure mode this guards against: asked "is there an
   * earlier train / later train", the model answered confidently from stale
   * training data ("it typically runs every two hours") instead of searching,
   * even though the exact same conversation had just searched successfully
   * for the same trip. `recentContext` is the last turn or two of
   * conversation.
   *
   * Two independent signals force it, either is enough:
   *  - an explicit external-fact cue ("train", "flight", the transit brand's
   *    category word) anywhere in the message or recent context, or
   *  - a comparative follow-up ("earlier", "later", "another", "sooner")
   *    where recent context already states a specific clock time. A brand
   *    name ("Brightline") rarely matches a fixed cue list, but a proposal
   *    that already names a real departure time ("9:38 PM") is unambiguous
   *    evidence the topic is a timetable, not a scheduling negotiation.
   */
  requiresLookupForFactQuestion(message: string, recentContext = ''): boolean {
    if (!this.isQuestion(message)) return false
    if (this.isSchedulingRequest(message)) return false
    const combined = normalize(`${message} ${recentContext}`)
    if (containsAny(combined, EXTERNAL_FACT_CUES)) return true
    // The comparative has to name a thing ("an earlier Brightline", "a later
    // one"), not the person's own plans: "can we meet earlier?" or "is there a
    // later time?" after "Lunch with Sam at 1 PM" is a calendar question, and
    // forcing a web search there replaced a valid calendar answer.
    const comparative = normalize(message).match(
      // "another" carries its own determiner ("is there another one?").
      /(?:\b(?:an?|the|any)\s+(?:earlier|later|different|sooner|next)|\banother)\s+([a-z]+)/,
    )
    const comparativeFollowUp = comparative !== null && !PRIVATE_PLAN_NOUNS.has(comparative[1])
    const recentContextHasClockTime = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.test(recentContext)
    return comparativeFollowUp && recentContextHasClockTime
  }

  /**
   * The search query for a forced follow-up lookup. "Is there an earlier
   * one?" names no route, operator or date on its own, so the recent turns
   * that established the topic ride along (bounded) or the search has nothing
   * to look up.
   */
  buildFactLookupQuery(message: string, recentContext = ''): string {
    const context = recentContext.replace(/\s+/g, ' ').trim()
    const tail = context.length > 400 ? context.slice(-400) : context
    return tail
      ? `Find the current official schedule/timetable fact for: ${message.trim()} (conversation so far: ${tail})`
      : `Find the current official schedule/timetable fact for: ${message.trim()}`
  }

  /**
   * The lookup query for a timetable follow-up, or null when the turn is not
   * one. Applies whether or not the model already chose `web_lookup`: its own
   * query for "is there an earlier one?" usually lacks the route, date and
   * operator, so the recent turns are attached either way.
   */
  factLookupQueryFor(message: string, recentContext = '', modelQuery?: string | null): string | null {
    if (!this.requiresLookupForFactQuestion(message, recentContext)) return null
    const subject = modelQuery?.trim() || message
    return this.buildFactLookupQuery(subject, recentContext)
  }

  /**
   * SRCH-013: the owner asked, in so many words, for the web. The route then
   * looks up instead of leaving it to the model, which otherwise answers from
   * memory.
   */
  requestsWebLookup(message: string): boolean {
    const text = normalize(message)
    if (!text) return false
    return EXPLICIT_WEB_REQUEST.some((pattern) => pattern.test(text))
  }

  /** The lookup query for an explicit web request, or null when the turn is not one. */
  explicitWebLookupQuery(message: string): string | null {
    return this.requestsWebLookup(message) ? message.trim().slice(0, 500) : null
  }

  private isSchedulingRequest(message: string): boolean {
    const text = normalize(message)
    return SCHEDULING_VERBS.some((verb) => (
      verb.includes(' ') ? text.includes(verb) : containsWord(text, verb)
    ))
  }

  /**
   * Whether a lookup is allowed at all for this turn.
   *
   * Permissive by design — the only refusal is a scheduling instruction with no
   * sign that anything outside the calendar is involved.
   */
  permitsLookup(message: string): boolean {
    if (!normalize(message)) return false
    if (this.requiresLookupForScheduling(message) || this.requestsWebLookup(message)) return true
    if (this.isQuestion(message) || this.mentionsExternalFact(message)) return true
    return !this.isSchedulingRequest(message)
  }

  /**
   * Whether ending the turn with an answer instead of a calendar write is
   * acceptable.
   *
   * A question that also asks to schedule ("when does it come out? add it")
   * still expects the write, so an explicit scheduling verb wins.
   */
  permitsAnswer(message: string): boolean {
    if (!this.isQuestion(message) && !containsAny(normalize(message), SEARCH_VERBS) && !this.requestsWebLookup(message)) return false
    return !this.isSchedulingRequest(message)
  }
}
