import type { ProposedBlock } from './studyPlanner'

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
}

function normalizeSubject(subject: string): string {
  return subject
    .replace(/^[\s,.-]+/, '')
    .replace(/[\s,.-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseBlockCount(messageLower: string): number | null {
  const numericMatch = messageLower.match(/\b(\d+)\s+study blocks?\b/)
  if (numericMatch) return Number.parseInt(numericMatch[1] ?? '0', 10)

  const wordMatch = messageLower.match(/\b(one|two|three|four|five|six)\s+study blocks?\b/)
  if (wordMatch) return NUMBER_WORDS[wordMatch[1] ?? ''] ?? null

  return null
}

function parseDurationMinutes(messageLower: string): number | null {
  if (/\bhalf an hour\b/.test(messageLower)) return 30
  if (/\ban hour\b/.test(messageLower) || /\ba 1 hour\b/.test(messageLower)) return 60

  const minutesMatch = messageLower.match(/\b(\d+)\s*(?:minutes?|mins?|min)\b/)
  if (minutesMatch) return Number.parseInt(minutesMatch[1] ?? '0', 10)

  const hoursMatch = messageLower.match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr)\b/)
  if (hoursMatch) return Math.round(Number.parseFloat(hoursMatch[1] ?? '0') * 60)

  return null
}

function extractSubjects(message: string): string[] {
  const messageLower = message.toLowerCase()
  const explicitNeedle = 'i need to do'
  const explicitIndex = messageLower.lastIndexOf(explicitNeedle)

  let subjectSource = ''
  if (explicitIndex >= 0) {
    subjectSource = message.slice(explicitIndex + explicitNeedle.length)
  } else {
    const forNeedle = ' for '
    const forIndex = messageLower.lastIndexOf(forNeedle)
    if (forIndex >= 0) {
      subjectSource = message.slice(forIndex + forNeedle.length)
    }
  }

  if (!subjectSource) return []

  const cleaned = subjectSource
    .replace(/\b(?:later today|today|tonight|this afternoon|this evening)\b/gi, '')
    .replace(/[.?!]+$/, '')
    .trim()

  return cleaned
    .split(/\s*,\s*|\s+and\s+/i)
    .map(normalizeSubject)
    .filter(Boolean)
}

function formatSubjectList(subjects: string[]): string {
  if (subjects.length === 0) return 'your tasks'
  if (subjects.length === 1) return subjects[0] ?? 'your task'
  if (subjects.length === 2) return `${subjects[0]} and ${subjects[1]}`
  return `${subjects.slice(0, -1).join(', ')}, and ${subjects[subjects.length - 1]}`
}

export function inferStudyBlocksIntentFromMessage(message: string) {
  const messageLower = message.toLowerCase()
  if (!/\bstudy blocks?\b/.test(messageLower)) return null

  const isLaterTodayRequest =
    /\blater today\b/.test(messageLower) ||
    /\btoday\b/.test(messageLower) ||
    /\btonight\b/.test(messageLower) ||
    /\bthis afternoon\b/.test(messageLower) ||
    /\bthis evening\b/.test(messageLower)

  if (!isLaterTodayRequest) return null

  const blockCount = parseBlockCount(messageLower)
  const subjects = extractSubjects(message)

  if (!blockCount) return null

  return {
    action: 'study_blocks' as const,
    block_count: blockCount,
    subjects,
    duration_minutes: parseDurationMinutes(messageLower),
    time_window: 'later_today' as const,
  }
}

export function resolveStudyBlocksIntentFromClarification(
  message: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
) {
  const durationMinutes = parseDurationMinutes(message.toLowerCase())
  if (!durationMinutes) return null

  const lastAssistantMessage = [...history].reverse().find((entry) => entry.role === 'assistant')?.content?.toLowerCase()
  if (!lastAssistantMessage) return null
  if (!lastAssistantMessage.includes('how long should each') || !lastAssistantMessage.includes('study block')) {
    return null
  }

  const lastUserMessage = [...history].reverse().find((entry) => entry.role === 'user')?.content
  if (!lastUserMessage) return null

  const priorIntent = inferStudyBlocksIntentFromMessage(lastUserMessage)
  if (!priorIntent) return null

  return {
    ...priorIntent,
    duration_minutes: durationMinutes,
  }
}

export function resolveStudyBlocksIntentFromContract(
  message: string,
  payload: {
    action?: string
    block_count?: number
    subjects?: string[]
    duration_minutes?: number | null
    time_window?: 'later_today' | 'today' | 'tonight'
  } | null | undefined,
) {
  const durationMinutes = parseDurationMinutes(message.toLowerCase())
  if (!durationMinutes || !payload || payload.action !== 'study_blocks') return null
  if (!payload.block_count || !Array.isArray(payload.subjects) || payload.subjects.length === 0) return null

  return {
    action: 'study_blocks' as const,
    block_count: payload.block_count,
    subjects: payload.subjects,
    duration_minutes: durationMinutes,
    time_window: payload.time_window ?? 'later_today',
  }
}

export function buildStudyBlocksClarificationMessage(subjects: string[], blockCount: number): string {
  const label = blockCount === 1 ? 'study block' : 'study blocks'
  return `How long should each of the ${blockCount} ${label} be for ${formatSubjectList(subjects)}?`
}

/**
 * Derives study subjects from a user's open tasks when they ask for study
 * blocks without naming subjects ("schedule study blocks tonight").
 * Overdue tasks come first (most overdue leading), then nearest due date.
 */
export function subjectsFromTasks(
  tasks: Array<{
    title: string
    due_at: string | null
    status?: string | null
  }>,
  limit: number,
  now: Date = new Date(),
): string[] {
  const closed = new Set(['completed', 'cancelled', 'canceled', 'done', 'archived'])

  const open = tasks
    .filter((t) => !closed.has((t.status ?? '').toLowerCase()))
    .filter((t) => t.due_at != null)
    .map((t) => ({ title: t.title, due: new Date(t.due_at as string) }))
    .filter((t) => !Number.isNaN(t.due.getTime()))

  const overdue = open
    .filter((t) => t.due.getTime() <= now.getTime())
    .sort((a, b) => a.due.getTime() - b.due.getTime())
  const upcoming = open
    .filter((t) => t.due.getTime() > now.getTime())
    .sort((a, b) => a.due.getTime() - b.due.getTime())

  return [...overdue, ...upcoming].slice(0, Math.max(0, limit)).map((t) => t.title)
}

export function assignSubjectsToStudyBlocks(
  blocks: ProposedBlock[],
  subjects: string[],
  durationMinutes: number,
): ProposedBlock[] {
  if (subjects.length === 0) return blocks

  const subjectAssignments = blocks.map((_, index) => subjects[index % subjects.length] ?? subjects[0] ?? 'Study')
  const totals = new Map<string, number>()
  const seen = new Map<string, number>()

  for (const subject of subjectAssignments) {
    totals.set(subject, (totals.get(subject) ?? 0) + 1)
  }

  return blocks.map((block, index) => {
    const subject = subjectAssignments[index] ?? subjects[0] ?? 'Study'
    const currentCount = (seen.get(subject) ?? 0) + 1
    seen.set(subject, currentCount)

    const totalForSubject = totals.get(subject) ?? 1
    const suffix = totalForSubject > 1 ? ` (${currentCount} of ${totalForSubject})` : ''

    return {
      ...block,
      title: `Study: ${subject}${suffix}`,
      description: `${durationMinutes} min study block for ${subject} scheduled around your existing calendar.`,
    }
  })
}
