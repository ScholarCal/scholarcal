/**
 * Rule parser: converts natural language rules into structured conditions.
 * Uses pattern matching for common rule types. Falls back to 'custom' for
 * unrecognized patterns (which get stored but need manual evaluation).
 */

export type ConditionType =
  | 'time_constraint'    // "never schedule before 9am" / "no meetings after 6pm"
  | 'day_constraint'     // "no meetings on weekends"
  | 'buffer_time'        // "15 min buffer between meetings"
  | 'conferencing_default' // "always add Teams to work meetings"
  | 'duration_limit'     // "meetings max 1 hour"
  | 'custom'             // unrecognized — stored as-is

export type ParsedCondition = {
  type: ConditionType
  // time_constraint
  not_before?: string    // "09:00"
  not_after?: string     // "18:00"
  // day_constraint
  blocked_days?: number[] // 0=Sun, 6=Sat
  // buffer_time
  buffer_minutes?: number
  // conferencing_default
  conferencing_type?: string // 'meet' | 'teams'
  conferencing_keyword?: string // trigger word: 'work', etc.
  // duration_limit
  max_duration_minutes?: number
  // custom — raw text for display
  raw?: string
}

const TIME_PATTERN = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i

function parseTime(match: RegExpMatchArray): string {
  let hours = parseInt(match[1], 10)
  const minutes = match[2] ? parseInt(match[2], 10) : 0
  const ampm = match[3]?.toLowerCase()

  if (ampm === 'pm' && hours < 12) hours += 12
  if (ampm === 'am' && hours === 12) hours = 0

  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`
}

export function parseRule(ruleText: string): ParsedCondition {
  const text = ruleText.toLowerCase().trim()

  // "never schedule before 9am" / "no meetings before 9:00"
  const beforeMatch = text.match(/(?:never|no|don'?t|not).*before\s+/i)
  if (beforeMatch) {
    const timeMatch = text.match(TIME_PATTERN)
    if (timeMatch) {
      return { type: 'time_constraint', not_before: parseTime(timeMatch) }
    }
  }

  // "no meetings after 6pm" / "never schedule after 18:00"
  const afterMatch = text.match(/(?:never|no|don'?t|not).*after\s+/i)
  if (afterMatch) {
    const timeMatch = text.match(TIME_PATTERN)
    if (timeMatch) {
      return { type: 'time_constraint', not_after: parseTime(timeMatch) }
    }
  }

  // "no meetings on weekends" / "no events on saturday or sunday"
  if (text.match(/(?:no|never|don'?t|not).*(?:weekend|saturday|sunday)/)) {
    const days: number[] = []
    if (text.includes('weekend') || text.includes('saturday')) days.push(6)
    if (text.includes('weekend') || text.includes('sunday')) days.push(0)
    return { type: 'day_constraint', blocked_days: days }
  }

  // "no meetings on monday" etc.
  const dayNames: Record<string, number> = {
    sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
    thursday: 4, friday: 5, saturday: 6,
  }
  for (const [name, num] of Object.entries(dayNames)) {
    if (text.match(new RegExp(`(?:no|never|don'?t|not).*${name}`))) {
      return { type: 'day_constraint', blocked_days: [num] }
    }
  }

  // "15 min buffer between meetings"
  const bufferMatch = text.match(/(\d+)\s*(?:min(?:ute)?s?)\s*buffer/)
  if (bufferMatch) {
    return { type: 'buffer_time', buffer_minutes: parseInt(bufferMatch[1], 10) }
  }

  // "always add teams/meet to meetings" / "default conferencing: teams"
  if (text.match(/(?:always|default).*(?:teams|meet)/)) {
    const confType = text.includes('teams') ? 'teams' : 'meet'
    const keyword = text.match(/(?:work|personal|team|client)\s*meeting/)?.[0]?.split(/\s/)[0] ?? undefined
    return { type: 'conferencing_default', conferencing_type: confType, conferencing_keyword: keyword }
  }

  // "meetings max 1 hour" / "no meetings longer than 2 hours"
  const durationMatch = text.match(/(?:max|no.*longer.*than|limit.*to)\s*(\d+)\s*hour/)
  if (durationMatch) {
    return { type: 'duration_limit', max_duration_minutes: parseInt(durationMatch[1], 10) * 60 }
  }
  const durationMinMatch = text.match(/(?:max|no.*longer.*than|limit.*to)\s*(\d+)\s*min/)
  if (durationMinMatch) {
    return { type: 'duration_limit', max_duration_minutes: parseInt(durationMinMatch[1], 10) }
  }

  // Fallback: custom
  return { type: 'custom', raw: ruleText }
}

/**
 * Derive which actions a rule applies to based on condition type.
 */
export function deriveActionFilter(condition: ParsedCondition): string[] | null {
  switch (condition.type) {
    case 'time_constraint':
    case 'day_constraint':
    case 'buffer_time':
    case 'duration_limit':
      return ['create_event', 'update_event']
    case 'conferencing_default':
      return ['create_event', 'add_conferencing']
    case 'custom':
      return null // applies to all
  }
}
