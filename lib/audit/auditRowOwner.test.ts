import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// SEC-019: "Users access own audit events" only lets a signed-in user insert rows
// whose user_id is their own. An insert without user_id is refused on website and
// app requests, and has no owner when an API key makes it.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => join(dir, file))
}

describe('SEC-019: audit rows name their owner', () => {
  it('sets user_id on every object inserted into audit_events', () => {
    const inserts = [...sourceFiles('app'), ...sourceFiles('lib')].flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(
        /from\('audit_events'\)\s*\.insert\(\{([\s\S]*?)\n\s*\}\)/g,
      )].map((match) => ({ file, body: match[1] })))

    // Guards against the scan silently finding nothing.
    expect(inserts.length).toBeGreaterThan(10)
    expect(inserts.filter(({ body }) => !/\buser_id\b/.test(body)).map(({ file }) => file)).toEqual([])
  })
})
