export type WorkflowBatchStep = {
  action?: string
  status?: string
  params?: Record<string, unknown> | null
}

/**
 * A completed batch-confirmation poll has no other user-visible receipt on
 * mobile, so this text is the only proof the user gets that "Confirm all"
 * actually created anything. It must name what was created, not just say the
 * workflow finished, and must not overclaim for the steps that failed or were
 * skipped.
 */
export function summarizeCompletedWorkflowBatch(steps: WorkflowBatchStep[]): string {
  const titles = steps
    .filter((step) => step.action === 'create_event' && step.status === 'completed')
    .flatMap((step) => (typeof step.params?.title === 'string' ? [step.params.title as string] : []))

  if (titles.length === 0) return 'The schedule was processed. Review the calendar for details.'
  if (titles.length === 1) return `Done — “${titles[0]}” is on your calendar.`

  const preview = titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')}, and ${titles.length - 3} more`
  return `Done — ${titles.length} calendar items are set: ${preview}.`
}
