import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

describe('supabase root types parity', () => {
  it('declares calendar_integrations in root supabase types', () => {
    const file = readFileSync(path.resolve(process.cwd(), 'types/supabase.ts'), 'utf8')

    expect(file).toContain('calendar_integrations:')
    expect(file).toContain('sync_cursor')
    expect(file).toContain(
      "provider: 'google' | 'apple' | 'canvas' | 'microsoft' | 'zoom' | 'caldav' | 'calendly'",
    )
  })
})
