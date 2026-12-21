type WorkflowStepLike = {
  action: string
  status: string
  params?: Record<string, unknown> | null
  result?: Record<string, unknown> | null
  error?: unknown
}

function clockLabel(iso: unknown, timezone: string): string | null {
  if (typeof iso !== 'string') return null
  const value = new Date(iso)
  if (!Number.isFinite(value.getTime())) return null
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(value)
  } catch {
    return null
  }
}

export function looksLikeWorkflowConflictQuestion(message: string): boolean {
  const normalized = message.trim().toLowerCase()
  if (!normalized.includes('conflict')) return false
  return /\b(what|which|where|show|list|tell|explain|status|are|is|why)\b/.test(normalized)
}

export function describePausedWorkflow(
  steps: WorkflowStepLike[],
  awaitingStep: WorkflowStepLike | null,
): string {
  if (!awaitingStep) {
    const failedStep = steps.find((step) => step.status === 'failed')
    if (failedStep) {
      const error = typeof failedStep.error === 'string'
        ? failedStep.error
        : 'the calendar operation failed'
      const completedCreates = steps.filter((step) => step.action === 'create_event' && step.status === 'completed').length
      return completedCreates === 0
        ? `I could not complete this schedule: ${error}. No events from this request were created.`
        : `I created ${completedCreates} event${completedCreates === 1 ? '' : 's'}, then the schedule stopped: ${error}.`
    }
    return 'This schedule is paused, but I could not identify the step that needs your response. Open the workflow card to review it.'
  }

  if (awaitingStep.status !== 'awaiting_conflict_resolution') {
    return 'This schedule is paused for your confirmation. Use the workflow card to confirm, skip, or cancel the pending step.'
  }

  const params = awaitingStep.params ?? {}
  const result = awaitingStep.result ?? {}
  const title = typeof params.title === 'string' ? params.title : 'the proposed event'
  const date = typeof params.date === 'string' ? params.date : null
  const timezone = typeof params.timezone === 'string' ? params.timezone : 'UTC'
  const conflicts = Array.isArray(result.conflicts) ? result.conflicts : []
  const conflictLabels = conflicts.flatMap((conflict) => {
    if (!conflict || typeof conflict !== 'object') return []
    const row = conflict as Record<string, unknown>
    const conflictTitle = typeof row.title === 'string' ? row.title : 'an existing event'
    const start = clockLabel(row.start_time, timezone)
    const end = clockLabel(row.end_time, timezone)
    return [`“${conflictTitle}”${start && end ? ` (${start}–${end})` : ''}`]
  })
  const conflictText = conflictLabels.length > 0
    ? conflictLabels.join(', ')
    : 'an existing calendar event'

  const completedCreates = steps.filter((step) => step.action === 'create_event' && step.status === 'completed').length
  const remainingCreates = steps.filter((step) => step.action === 'create_event' && step.status === 'pending').length
  const progress = completedCreates === 0
    ? `I have not created any events from this request yet; ${remainingCreates} later event${remainingCreates === 1 ? '' : 's'} remain queued behind this decision.`
    : `I created ${completedCreates} earlier event${completedCreates === 1 ? '' : 's'}; ${remainingCreates} later event${remainingCreates === 1 ? '' : 's'} remain queued.`

  const suggested = result.suggestedTime && typeof result.suggestedTime === 'object'
    ? result.suggestedTime as Record<string, unknown>
    : null
  const suggestion = typeof suggested?.display === 'string'
    ? ` The nearest open alternative is ${suggested.display}.`
    : ''

  return `I found a conflict for “${title}”${date ? ` on ${date}` : ''}: it overlaps ${conflictText}. ${progress}${suggestion} Use the workflow card to choose the alternative, schedule anyway, skip this item, or cancel the workflow.`
}
