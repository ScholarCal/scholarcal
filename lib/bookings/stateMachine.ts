/**
 * State machine for agent booking negotiations.
 * Enforces valid status transitions.
 */

export type NegotiationAction = 'reschedule' | 'propose' | 'counter' | 'accept' | 'cancel' | 'finalize'

const VALID_TRANSITIONS: Record<NegotiationAction, string[]> = {
  reschedule: ['agreed'],
  propose: ['proposed', 'countered'],
  counter: ['proposed', 'countered'],
  accept: ['proposed', 'countered'],
  cancel: ['proposed', 'countered', 'agreed', 'finalizing'],
  finalize: ['agreed'],
}

export type TransitionResult =
  | { valid: true }
  | { valid: false; error: string; code: 'INVALID_STATUS' }

export function assertValidTransition(
  currentStatus: string,
  action: NegotiationAction,
): TransitionResult {
  const allowed = VALID_TRANSITIONS[action]
  if (!allowed) {
    return { valid: false, error: `Unknown action: ${action}`, code: 'INVALID_STATUS' }
  }
  if (!allowed.includes(currentStatus)) {
    return {
      valid: false,
      error: `Cannot ${action} negotiation in '${currentStatus}' status. Allowed from: ${allowed.join(', ')}`,
      code: 'INVALID_STATUS',
    }
  }
  return { valid: true }
}
