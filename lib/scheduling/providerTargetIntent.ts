export type ExplicitCalendarProvider = 'google' | 'microsoft'

const PROVIDER_PATTERNS: Array<{
  provider: ExplicitCalendarProvider
  pattern: RegExp
}> = [
  { provider: 'google', pattern: /\b(?:google(?:\s+calendar)?|gcal)\b/gi },
  {
    provider: 'microsoft',
    pattern: /\b(?:outlook(?:\s+calendar)?|microsoft(?:\s+365)?(?:\s+calendar)?|office\s*365(?:\s+calendar)?)\b/gi,
  },
]

const SCHOLARCAL_ONLY = /\b(?:scholarcal\s+only|only\s+(?:(?:in|on|to|into)\s+)?scholarcal)\b/i
const NEGATION_BEFORE_PROVIDER = /\b(?:do\s+not|don['’]?t|dont|not|without|except|excluding|avoid|instead\s+of)\b[^.!?]{0,45}$/i
const DESTINATION_CUE_BEFORE_PROVIDER = /\b(?:to|on|in|into|onto|use)\s+(?:(?:my|the|both|only)\s+)*$/i
const DESTINATION_CUE_AFTER_PROVIDER = /^\s+(?:only|as\s+(?:my\s+|the\s+)?(?:calendar|destination))\b/i
const PROVIDER_WRITE_VERB = /\b(?:add|create|schedule|sync|save|copy|push|put|export|publish)\b/i
const EXPLICIT_CONFERENCING_CUE = /\b(?:google\s+meet|(?:meet|meeting|video|call)\s+link|video\s+(?:call|meeting|conference)|(?:virtual|online)\s+(?:meeting|call)|zoom(?:\s+(?:meeting|call))?|webex|microsoft\s+teams|teams\s+(?:meeting|call)|conferenc(?:e|ing)(?:\s+link)?)\b/i
const CONFIRMATION_REQUIRED_UPDATE_FIELDS = new Set([
  'date',
  'start_time',
  'end_time',
  'participants',
  'all_day',
  'recurrence_rule',
  'meeting_link',
  'reminders',
  'reminder_schedule',
  'reminder_minutes',
  'reminder_local_times',
  'status',
])

// Immediate provider enrichment is intentionally narrow. These raw-text
// checks are independent of model extraction so an omitted or understated
// field cannot turn a higher-risk compound command into an automatic write.
const RAW_TIME_MUTATION_CUE = /(?:\b(?:move|reschedule|postpone|delay|shift|extend|shorten)\b|\bbring\b[^.!?\n]{0,24}\b(?:forward|back)\b|\b(?:change|update|set|adjust|edit|make)\b[^.!?\n]{0,64}\b(?:date|time|start(?:ing)?|end(?:ing)?|duration|the\s+day|today|tomorrow|tonight|(?:next|this)\s+(?:week|month|year)|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}:\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?|\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?)|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{4}-\d{1,2}-\d{1,2})\b|\b(?:add|subtract)\s+\d+\s+(?:minutes?|hours?|days?)\b|\b(?:start|end)\s+(?:it|this|that|the\s+(?:event|meeting|appointment))\b|\b(?:\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)|today|tomorrow|tonight)\b[^.!?\n]{0,24}\b(?:instead|earlier|later)\b)/i
const RAW_PARTICIPANT_MUTATION_CUE = /(?:\b(?:invite|invites|invited|inviting|uninvite|uninvited|attendee|attendees|participant|participants|guest|guests|invitee|invitees|rsvp)\b|\b(?:send|issue)\b[^.!?\n]{0,24}\b(?:invite|invitation)\b|\b(?:add|remove|include|exclude)\b[^.!?\n]{0,48}\b(?:to|from)\s+(?:the\s+)?(?:event|meeting|appointment|guest\s+list|attendee\s+list)\b|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b)/i
const RAW_RECURRENCE_MUTATION_CUE = /(?:\b(?:repeat|repeats|repeated|repeating|recurrence|recurrent|recurring|daily|weekly|biweekly|fortnightly|monthly|quarterly|yearly|annually)\b|\b(?:every|each)\s+(?:(?:other|\d+|two|three|four)\s+)?(?:day|weekday|weekend|week|month|quarter|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(?:once|twice)\s+(?:a|per)\s+(?:day|week|month|year)\b|\b(?:on\s+)?(?:weekdays|weekends|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b|\bfor\s+(?:the\s+)?next\s+\d+\s+(?:days?|weeks?|months?|years?)\b)/i
const RAW_DELETION_OR_CANCELLATION_CUE = /(?:\b(?:delete|deletes|deleted|deleting|erase|erases|erased|erasing|trash|discard)\b|\b(?:cancel|cancels|canceled|cancelled|canceling|cancelling|cancellation)\b|\bremove\s+(?:it|this|that|(?:the\s+)?(?:event|meeting|appointment))\b)/i
const RAW_REMINDER_MUTATION_CUE = /(?:\b(?:set|add|create|change|update|move|remove|delete|disable|enable|snooze)\b[^.!?\n]{0,48}\b(?:reminder|reminders|notification|notifications|alert|alerts|alarm|alarms)\b|\bturn\s+(?:on|off)\b[^.!?\n]{0,24}\b(?:reminder|reminders|notification|notifications|alert|alerts|alarm|alarms)\b|\b(?:remind|notify|alert)\s+(?:me|us|them|him|her)\b|\b\d+\s+(?:minutes?|hours?|days?)\s+before\b)/i

function rawMessageRequiresUpdateConfirmation(message: string): boolean {
  return RAW_TIME_MUTATION_CUE.test(message)
    || RAW_PARTICIPANT_MUTATION_CUE.test(message)
    || RAW_RECURRENCE_MUTATION_CUE.test(message)
    || EXPLICIT_CONFERENCING_CUE.test(message)
    || RAW_DELETION_OR_CANCELLATION_CUE.test(message)
    || RAW_REMINDER_MUTATION_CUE.test(message)
}

/**
 * Returns null when the current message contains no explicit destination
 * instruction. An empty array is an explicit ScholarCal-only/no-external
 * override. This distinction lets saved defaults continue to apply when the
 * user simply omits a destination.
 */
export function explicitProviderTargetOverride(
  message: string,
): ExplicitCalendarProvider[] | null {
  if (SCHOLARCAL_ONLY.test(message)) return []

  const matches: Array<{
    provider: ExplicitCalendarProvider
    negated: boolean
    destinationCue: boolean
  }> = []

  for (const { provider, pattern } of PROVIDER_PATTERNS) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(message)) !== null) {
      const prefix = message.slice(Math.max(0, match.index - 64), match.index)
      const suffix = message.slice(match.index + match[0].length, match.index + match[0].length + 48)
      matches.push({
        provider,
        negated: NEGATION_BEFORE_PROVIDER.test(prefix),
        destinationCue: DESTINATION_CUE_BEFORE_PROVIDER.test(prefix)
          || DESTINATION_CUE_AFTER_PROVIDER.test(suffix),
      })
    }
  }

  // A product name in an event title or an email source is not a destination.
  // Once a real destination cue is present, coordinated phrases such as
  // "to both Google and Outlook" include every non-negated provider mention.
  if (!matches.some((match) => match.destinationCue)) return null
  return Array.from(new Set(matches.flatMap((match) => match.negated ? [] : [match.provider])))
}

/**
 * Raw user text is authoritative for an explicitly named destination. The LLM
 * may extract the rest of the event, but it cannot omit Google/Outlook or add a
 * provider the user did not name in the current command.
 */
export function applyExplicitProviderTargetOverride(
  intent: unknown,
  message: string,
): unknown {
  const override = explicitProviderTargetOverride(message)
  if (override === null || !intent || typeof intent !== 'object') return intent

  const candidate = intent as { action?: unknown; event?: unknown }
  if ((candidate.action !== 'create' && candidate.action !== 'update')
    || !candidate.event
    || typeof candidate.event !== 'object') {
    return intent
  }

  const event: Record<string, unknown> = {
    ...(candidate.event as Record<string, unknown>),
    target_providers: override,
  }

  // A calendar-provider name is not a conferencing request. Deterministically
  // remove a model-hallucinated Meet/Teams/Zoom flag unless the raw user text
  // explicitly asks for conferencing.
  if (!EXPLICIT_CONFERENCING_CUE.test(message)) {
    delete event.meeting_link
    return {
      ...candidate,
      addMeet: false,
      addZoom: false,
      addTeams: false,
      event,
    }
  }

  return {
    ...candidate,
    event,
  }
}

/**
 * A raw imperative such as "add it to my Google Calendar" is itself the
 * user's authorization for a non-recurring, non-participant provider update.
 * Riskier changes continue through the explicit confirmation-card policy.
 */
export function explicitlyAuthorizesImmediateProviderUpdate(
  intent: unknown,
  message: string,
): boolean {
  const providers = explicitProviderTargetOverride(message)
  if (!providers?.length || !PROVIDER_WRITE_VERB.test(message)) return false
  if (rawMessageRequiresUpdateConfirmation(message)) return false
  if (!intent || typeof intent !== 'object') return false

  const candidate = intent as {
    action?: unknown
    event?: unknown
    addMeet?: unknown
    addZoom?: unknown
    addTeams?: unknown
  }
  if (candidate.action !== 'update'
    || !candidate.event
    || typeof candidate.event !== 'object'
    || candidate.addMeet === true
    || candidate.addZoom === true
    || candidate.addTeams === true) {
    return false
  }

  return !Object.keys(candidate.event as Record<string, unknown>)
    .some((field) => CONFIRMATION_REQUIRED_UPDATE_FIELDS.has(field))
}
