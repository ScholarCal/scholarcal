export type CompletionWorkflowStep = {
  action: string
  status: string
  params?: Record<string, unknown> | null
  result?: Record<string, unknown> | null
}

export type CompletionWorkflow = {
  steps: CompletionWorkflowStep[]
}

function extractWorkflowRecipients(step: CompletionWorkflowStep): string[] {
  const resultTo = (step.result as { to?: unknown } | null | undefined)?.to
  const paramsTo = (step.params as { to?: unknown } | null | undefined)?.to

  for (const candidate of [resultTo, paramsTo]) {
    if (Array.isArray(candidate)) {
      const emails = candidate.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      if (emails.length > 0) return emails
    } else if (typeof candidate === 'string' && candidate.trim()) {
      return [candidate.trim()]
    }
  }
  return []
}

function humanList(values: string[]): string {
  if (values.length <= 1) return values[0] ?? ''
  if (values.length === 2) return `${values[0]} and ${values[1]}`
  return `${values.slice(0, -1).join(', ')}, and ${values.at(-1)}`
}

function friendlyClock(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return null
  const [hour, minute] = value.split(':').map(Number)
  const suffix = hour >= 12 ? 'PM' : 'AM'
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`
}

function friendlyDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`))
}

function schedulePhrase(createdEvents: CompletionWorkflowStep[]): string {
  const first = createdEvents[0]?.params ?? {}
  const last = createdEvents.at(-1)?.params ?? {}
  const firstDate = friendlyDate(first.date)
  const lastDate = friendlyDate(last.end_date ?? last.date)
  const startsAt = friendlyClock(first.start_time)
  const endsAt = friendlyClock(last.end_time)

  if (first.all_day === true) {
    if (firstDate && lastDate && firstDate !== lastDate) return ` from ${firstDate} through ${lastDate}`
    return firstDate ? ` on ${firstDate}` : ''
  }
  if (firstDate && lastDate && firstDate !== lastDate) {
    return ` from ${firstDate}${startsAt ? ` at ${startsAt}` : ''} through ${lastDate}${endsAt ? ` at ${endsAt}` : ''}`
  }
  return `${firstDate ? ` on ${firstDate}` : ''}${startsAt && endsAt ? ` from ${startsAt} to ${endsAt}` : ''}`
}

export function buildWorkflowCompletionMessage(workflow: CompletionWorkflow): string {
  const completedSteps = workflow.steps.filter((step) => step.status === 'completed')
  const sendEmailStep = [...completedSteps].reverse().find((step) => step.action === 'send_email')
  if (sendEmailStep) {
    const recipients = extractWorkflowRecipients(sendEmailStep)
    return `Done. I sent the email to ${recipients.length > 0 ? recipients.join(', ') : 'the recipient'}. Would you like help with anything else?`
  }

  const draftEmailStep = [...completedSteps].reverse().find((step) => step.action === 'draft_email')
  if (draftEmailStep) {
    const recipients = extractWorkflowRecipients(draftEmailStep)
    return `Done. I drafted the email for ${recipients.length > 0 ? recipients.join(', ') : 'the recipient'}. Would you like me to make any changes?`
  }

  const createdEvents = completedSteps.filter((step) => step.action === 'create_event')
  if (createdEvents.length > 0) {
    const rawTitles = createdEvents.map((step) => {
      const eventTitle = (step.result as { event?: { title?: unknown } } | null | undefined)?.event?.title
      return typeof eventTitle === 'string' && eventTitle.trim()
        ? eventTitle.trim()
        : typeof step.params?.title === 'string' ? step.params.title.trim() : 'Calendar item'
    })
    const contactCandidates = rawTitles
      .map((title) => title.match(/\s+for\s+([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*)*)$/iu)?.[1] ?? null)
      .filter((value): value is string => Boolean(value))
    const commonContact = contactCandidates.length === rawTitles.length
      && contactCandidates.every((value) => value.toLocaleLowerCase() === contactCandidates[0].toLocaleLowerCase())
      ? contactCandidates[0]
      : null
    const escapedContact = commonContact?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const titles = rawTitles.map((title) => commonContact && escapedContact
      ? title.replace(new RegExp(`\\s+for\\s+${escapedContact}$`, 'i'), '')
      : title)
    const remindersMissing = createdEvents.every((step) => {
      const reminders = step.params?.reminder_minutes
      const localReminders = step.params?.reminder_local_times
      return (!Array.isArray(reminders) || reminders.length === 0)
        && (!Array.isArray(localReminders) || localReminders.length === 0)
    })
    const contact = commonContact ? ` for ${commonContact}` : ''
    return `Done — I scheduled ${humanList(titles)}${contact}${schedulePhrase(createdEvents)}.${remindersMissing ? ' Would you like a reminder?' : ''}`
  }

  if (completedSteps.length === 0) return "Done — there wasn't anything left to do there."
  return completedSteps.length === 1
    ? 'Done — that\'s taken care of. Anything else?'
    : `Done — all ${completedSteps.length} steps are taken care of. Anything else?`
}
