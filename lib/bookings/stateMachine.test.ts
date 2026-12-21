import { describe, it, expect } from 'vitest'
import { assertValidTransition, type NegotiationAction } from './stateMachine'

describe('assertValidTransition', () => {
  const validCases: [NegotiationAction, string][] = [
    ['propose', 'proposed'],
    ['propose', 'countered'],
    ['counter', 'proposed'],
    ['counter', 'countered'],
    ['accept', 'proposed'],
    ['accept', 'countered'],
    ['cancel', 'proposed'],
    ['cancel', 'countered'],
    ['cancel', 'agreed'],
    ['cancel', 'finalizing'],
    ['finalize', 'agreed'],
  ]

  it.each(validCases)('%s from %s → valid', (action, status) => {
    expect(assertValidTransition(status, action)).toEqual({ valid: true })
  })

  const invalidCases: [NegotiationAction, string][] = [
    ['propose', 'agreed'],
    ['propose', 'finalized'],
    ['propose', 'canceled'],
    ['counter', 'agreed'],
    ['counter', 'finalized'],
    ['accept', 'agreed'],
    ['accept', 'finalized'],
    ['accept', 'canceled'],
    ['cancel', 'finalized'],
    ['cancel', 'expired'],
    ['finalize', 'proposed'],
    ['finalize', 'countered'],
    ['finalize', 'finalized'],
    ['finalize', 'canceled'],
  ]

  it.each(invalidCases)('%s from %s → invalid', (action, status) => {
    const result = assertValidTransition(status, action)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_STATUS')
    }
  })
})
