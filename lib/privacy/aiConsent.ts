import { NextResponse } from 'next/server'
import { AI_PERMISSION_REQUIRED_CODE, AI_PERMISSION_REQUIRED_MESSAGE } from './aiDisclosure'
import { readAiDataConsent } from './aiConsentStore'

/**
 * SEC-018: an account that turned AI features off sends nothing to an AI
 * company, whichever client or background job asks.
 *
 * Never asked (null) keeps working: web accounts predate the question, and the
 * iPhone app asks before its first AI request (IOS-028).
 */
export class AiPermissionError extends Error {
  readonly code = AI_PERMISSION_REQUIRED_CODE
  constructor() {
    super(AI_PERMISSION_REQUIRED_MESSAGE)
    this.name = 'AiPermissionError'
  }
}

/** For background work: false when declined, and false when we cannot tell. */
export async function isAiAllowed(userId: string): Promise<boolean> {
  try {
    return (await readAiDataConsent(userId)) !== 'declined'
  } catch (error) {
    console.warn('[ai-permission] lookup failed; AI work skipped', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}

/** For code that already treats a thrown AI call as "no answer". */
export async function assertAiAllowed(userId: string): Promise<void> {
  if (!(await isAiAllowed(userId))) throw new AiPermissionError()
}

/** For routes: null when the request may go ahead, otherwise the response to send. */
export async function aiPermissionGate(userId: string): Promise<NextResponse | null> {
  let consent
  try {
    consent = await readAiDataConsent(userId)
  } catch (error) {
    console.error('[ai-permission] lookup failed', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Could not check your AI setting. Try again shortly.', code: 'AI_PERMISSION_LOOKUP_FAILED' },
      { status: 503 },
    )
  }
  if (consent !== 'declined') return null
  return NextResponse.json(
    { error: AI_PERMISSION_REQUIRED_MESSAGE, code: AI_PERMISSION_REQUIRED_CODE },
    { status: 403 },
  )
}
