import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migrationsDir = new URL('../../supabase/migrations/', import.meta.url)
const FILE = '20261123150000_live_activity_token_check.sql'
const sql = readFileSync(new URL(FILE, migrationsDir), 'utf8')
const withoutComments = (text: string) => text.replace(/--.*$/gm, '')

describe('Live Activity token check (NTF-021)', () => {
  it('TC-NTF021-06: the token check has no regex bound PostgreSQL rejects', () => {
    const body = withoutComments(sql)
    expect(body).toMatch(/drop constraint if exists live_activity_tokens_token_check/)
    expect(body).toMatch(/length\(token\) between 16 and 512 and token ~ '\^\[0-9a-f\]\+\$'/)
    expect(body).not.toMatch(/\{\d+(,\d*)?\}/)
  })

  it('TC-NTF021-07: no later migration uses a regex repetition count above 255', () => {
    const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql') && name >= FILE)
    for (const name of files) {
      const body = withoutComments(readFileSync(new URL(name, migrationsDir), 'utf8'))
      for (const match of body.matchAll(/~\*?\s*'[^']*'/g)) {
        for (const bound of match[0].matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
          expect(Math.max(Number(bound[1]), Number(bound[2] || 0)), name).toBeLessThanOrEqual(255)
        }
      }
    }
  })
})
