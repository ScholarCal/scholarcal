import { describe, expect, it } from 'vitest'
import {
  normalizeScholarCalBase,
  normalizeSupabaseOrigin,
  scholarCalApiUrl,
  scholarCalConnectionError,
  supabaseRefreshUrl,
} from './config.js'

describe('ScholarCal extension configuration', () => {
  it.each([
    ['scholarcal.com', 'https://scholarcal.com'],
    ['https://scholarcal.com', 'https://scholarcal.com'],
    ['http://scholarcal.com', 'https://scholarcal.com'],
    ['https://www.scholarcal.com/', 'https://scholarcal.com'],
    ['localhost:3001', 'http://localhost:3001'],
    ['http://127.0.0.1:3001/', 'http://127.0.0.1:3001'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeScholarCalBase(input)).toBe(expected)
  })

  it.each([
    '',
    'https://attacker.example',
    'https://scholarcal.com/notes',
    'https://user:password@scholarcal.com',
    'https://scholarcal.com:8443',
    'https://localhost:3001',
  ])('rejects an unsafe or unsupported base: %s', (input) => {
    expect(() => normalizeScholarCalBase(input)).toThrow()
  })

  it('constructs only relative ScholarCal API URLs', () => {
    const base = normalizeScholarCalBase('scholarcal.com')
    expect(scholarCalApiUrl(base, '/api/notes?limit=100')).toBe('https://scholarcal.com/api/notes?limit=100')
    expect(() => scholarCalApiUrl(base, 'https://attacker.example/api/notes')).toThrow()
    expect(() => scholarCalApiUrl(base, '//attacker.example/api/notes')).toThrow()
    expect(() => scholarCalApiUrl(base, '/notes')).toThrow()
  })

  it('turns an opaque fetch failure into an actionable extension error', () => {
    expect(scholarCalConnectionError(new TypeError('Failed to fetch'), 'https://scholarcal.com').message)
      .toContain('deploy the latest ScholarCal server, then reload the extension')
  })

  it.each([
    'https://eyeiwbznnhsdefhqjqow.supabase.co',
    'https://eyeiwbznnhsdefhqjqow.supabase.co/',
  ])('accepts the configured Supabase project origin: %s', (input) => {
    expect(normalizeSupabaseOrigin(input)).toBe('https://eyeiwbznnhsdefhqjqow.supabase.co')
  })

  it.each([
    'http://eyeiwbznnhsdefhqjqow.supabase.co',
    'https://other-project.supabase.co',
    'https://eyeiwbznnhsdefhqjqow.supabase.co:8443',
    'https://eyeiwbznnhsdefhqjqow.supabase.co/auth/v1',
    'https://user:password@eyeiwbznnhsdefhqjqow.supabase.co',
    'https://eyeiwbznnhsdefhqjqow.supabase.co?next=https://attacker.example',
  ])('rejects an untrusted Supabase origin before refresh: %s', (input) => {
    expect(() => normalizeSupabaseOrigin(input)).toThrow()
    expect(() => supabaseRefreshUrl(input)).toThrow()
  })

  it('constructs the refresh endpoint only after exact-origin validation', () => {
    expect(supabaseRefreshUrl('https://eyeiwbznnhsdefhqjqow.supabase.co/')).toBe(
      'https://eyeiwbznnhsdefhqjqow.supabase.co/auth/v1/token?grant_type=refresh_token',
    )
  })
})
