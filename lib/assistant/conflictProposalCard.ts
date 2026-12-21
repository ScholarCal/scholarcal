/**
 * The "Schedule anyway" card for a proposal that clashes with the calendar
 * (AST-019). Shared by the web chat and the iPhone app so both read the
 * server's response the same way and send the same confirmation.
 */

export type ConflictProposalCard = {
  workflowId: string
}

/**
 * A clashing proposal the owner can still add as shown. The server keeps the
 * stage `clarification` (older app builds show it as text), so the card is
 * keyed on the code plus the planned workflow, never on the stage alone.
 */
export function readConflictProposalCard(data: Record<string, unknown> | null | undefined): ConflictProposalCard | null {
  if (!data || data.code !== 'BATCH_PROPOSAL_CONFLICT') return null
  if (data.conflict_override_available !== true) return null
  if (typeof data.workflow_id !== 'string' || !data.workflow_id) return null
  return { workflowId: data.workflow_id }
}

/** Body of the confirm_all request; "Schedule anyway" adds the override flag. */
export function confirmAllRequestBody(scheduleAnyway: boolean): { action: 'confirm_all'; override_conflicts?: true } {
  return scheduleAnyway ? { action: 'confirm_all', override_conflicts: true } : { action: 'confirm_all' }
}

/** What "Pick another time" sends as the owner's next message. */
export const PICK_ANOTHER_TIME_MESSAGE = 'Pick a different time for these that doesn’t overlap anything on my calendar.'
