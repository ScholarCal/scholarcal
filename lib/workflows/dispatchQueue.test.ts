import { describe, expect, it } from 'vitest'

import {
  buildWorkflowDispatchDedupeKey,
  computeRetryDelayMs,
  isRetryableWorkflowDispatchError,
} from './dispatchQueue'

describe('workflow dispatch queue helpers', () => {
  it('builds dedupe keys for workflow-wide and step-specific actions', () => {
    expect(buildWorkflowDispatchDedupeKey('wf-1', 'run')).toBe('wf-1:run')
    expect(buildWorkflowDispatchDedupeKey('wf-1', 'confirm', 'step-9')).toBe('wf-1:confirm:step-9')
  })

  it('backs off retries exponentially with a cap', () => {
    expect(computeRetryDelayMs(1)).toBe(1000)
    expect(computeRetryDelayMs(2)).toBe(2000)
    expect(computeRetryDelayMs(7)).toBe(60000)
  })

  it('flags transient worker errors as retryable', () => {
    expect(isRetryableWorkflowDispatchError('Network timeout while sending email')).toBe(true)
    expect(isRetryableWorkflowDispatchError('429 rate limit from provider')).toBe(true)
    expect(isRetryableWorkflowDispatchError('Blocked by rule')).toBe(false)
  })
})
