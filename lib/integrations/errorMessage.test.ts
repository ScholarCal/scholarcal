import { describe, expect, it } from 'vitest'
import { integrationErrorMessage } from './errorMessage'

describe('integrationErrorMessage', () => {
  it('keeps ordinary Error messages', () => {
    expect(integrationErrorMessage(new Error('token expired'))).toBe('token expired')
  })

  it('keeps PostgREST diagnostics from plain objects', () => {
    expect(integrationErrorMessage({
      code: '42P10',
      message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
      details: 'external_events conflict target is invalid',
    })).toContain('code=42P10')
    expect(integrationErrorMessage({ code: '42P10', message: 'constraint mismatch' })).toContain('constraint mismatch')
  })

  it('uses a stable fallback for unknown values', () => {
    expect(integrationErrorMessage({})).toBe('Unhandled integration error')
  })
})
