import { describe, expect, it } from 'vitest'
import {
  normalizeScholarCalBase,
  normalizeSupabaseOrigin,
  scholarCalApiUrl,
  supabaseRefreshUrl,
} from './config.production.js'

describe('production extension origin config', () => {
  it.each([
    'scholarcal.com',
    'https://scholarcal.com',
    'http://scholarcal.com',
    'https://www.scholarcal.com',
  ])('normalizes %s before a credentialed request', (input) => {
    expect(normalizeScholarCalBase(input)).toBe('https://scholarcal.com')
  })

  it.each([
    'http://localhost:3001',
    'http://127.0.0.1:3001',
    'https://example.com',
    'https://scholarcal.com/path',
    'https://scholarcal.com:8443',
  ])('rejects non-production input %s', (input) => {
    expect(() => normalizeScholarCalBase(input)).toThrow()
  })

  it('allows only relative ScholarCal API paths', () => {
    expect(scholarCalApiUrl('https://scholarcal.com', '/api/notes')).toBe(
      'https://scholarcal.com/api/notes',
    )
    expect(() => scholarCalApiUrl('https://scholarcal.com', 'https://example.com/api/notes')).toThrow()
  })

  it('pins refresh credentials to the configured Supabase project', () => {
    expect(normalizeSupabaseOrigin('https://eyeiwbznnhsdefhqjqow.supabase.co/')).toBe(
      'https://eyeiwbznnhsdefhqjqow.supabase.co',
    )
    expect(() => normalizeSupabaseOrigin('http://eyeiwbznnhsdefhqjqow.supabase.co')).toThrow()
    expect(() => normalizeSupabaseOrigin('https://other-project.supabase.co')).toThrow()
    expect(() => normalizeSupabaseOrigin('https://eyeiwbznnhsdefhqjqow.supabase.co:8443')).toThrow()
    expect(() => normalizeSupabaseOrigin('https://eyeiwbznnhsdefhqjqow.supabase.co/auth/v1')).toThrow()
    expect(() => supabaseRefreshUrl('https://attacker.example')).toThrow()
  })
})
