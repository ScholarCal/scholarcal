import { after } from 'next/server'
import { recordCreditShadow, type ShadowOperationInput } from './shadowMeter'

/**
 * Runs `work` after the response is sent, so the credits meter (CRD-001) adds
 * no latency and cannot fail the request. Outside a request scope (tests,
 * scripts) it runs detached. Failures are swallowed.
 */
export function runAfterResponse(work: () => Promise<void>): void {
  const run = () => work().catch(() => undefined)
  try {
    after(run)
  } catch {
    void run()
  }
}

/** Records a shadow credit operation after the response is sent. */
export function recordCreditShadowInBackground(input: ShadowOperationInput): void {
  runAfterResponse(() => recordCreditShadow(input))
}
