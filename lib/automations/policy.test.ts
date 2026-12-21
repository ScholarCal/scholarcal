import { describe, expect, it } from 'vitest'
import { validateStepsForTier } from './policy'
import type { AutomationStep } from './schema'

function step(input: Partial<AutomationStep>): AutomationStep {
  return {
    contract: 'gmail.clean',
    risk: 'LOW',
    confirm: false,
    payload: {},
    ...input,
  }
}

describe('automation policy', () => {
  it('allows LOW gmail.clean for archive/read actions', () => {
    const result = validateStepsForTier([
      step({
        contract: 'gmail.clean',
        risk: 'LOW',
        confirm: false,
        payload: { allowed_actions: ['archive', 'mark_read'] },
      }),
    ], 'standard_user')

    expect(result.valid).toBe(true)
    expect(result.errors).toHaveLength(0)
  })

  it('requires HIGH + confirmation for destructive gmail.clean', () => {
    const result = validateStepsForTier([
      step({
        contract: 'gmail.clean',
        risk: 'LOW',
        confirm: false,
        payload: { allowed_actions: ['trash'] },
      }),
    ], 'standard_user')

    expect(result.valid).toBe(false)
    expect(result.errors.join('\n')).toContain('must be HIGH risk')
    expect(result.errors.join('\n')).toContain('must require confirmation')
  })

  it('enforces gmail.send as HIGH risk', () => {
    const result = validateStepsForTier([
      step({
        contract: 'gmail.send',
        risk: 'MED',
        confirm: true,
      }),
    ], 'standard_user')

    expect(result.valid).toBe(false)
    expect(result.errors.join('\n')).toContain('gmail.send must be HIGH risk')
  })
})
