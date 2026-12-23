import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// AST-079: every event_type the app writes to audit_events must pass
// audit_events_event_type_check. Otherwise the best-effort audit insert is
// rejected and the API answers "Audit write failed: ... audit_events_event_type_check"
// (seen on every event moved to another calendar through PATCH /api/events).
const root = fileURLToPath(new URL('../../', import.meta.url))

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) sourceFiles(p, out)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

// Audit helpers that take the event type as an argument and insert it into audit_events.
const AUDIT_HELPERS = ['insertAudit', 'cancelTaskIds']

function writtenEventTypes(): Set<string> {
  const types = new Set<string>()
  for (const file of [...sourceFiles(join(root, 'app')), ...sourceFiles(join(root, 'lib'))]) {
    const src = readFileSync(file, 'utf8')
    // Direct inserts: event_type: 'x'  and  event_type: cond ? 'x' : 'y' (possibly over several lines)
    if (src.includes("from('audit_events')")) {
      for (const m of src.matchAll(/event_type:\s*((?:[^,}\n]|\n\s*[?:(])+)/g)) {
        const values = m[1].replace(/[!=]==?\s*'[^']*'/g, '')
        for (const lit of values.matchAll(/'([A-Za-z_]+)'/g)) types.add(lit[1])
      }
    }
    // Helper calls: insertAudit(db, user, 'automation', id, 'AUTOMATION_CREATED', ...)
    for (const helper of AUDIT_HELPERS) {
      for (const m of src.matchAll(new RegExp(`\\b${helper}\\(([^;]*?)\\)\\s*(?:;|\\n)`, 'g'))) {
        for (const lit of m[1].matchAll(/'([A-Z][A-Z_]+)'/g)) types.add(lit[1])
      }
    }
  }
  return types
}

function latestEventTypeCheck(): string {
  const dir = join(root, 'supabase/migrations')
  let latest = ''
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8')
    for (const m of sql.matchAll(/ADD CONSTRAINT\s+"?audit_events_event_type_check"?\s+CHECK\s*\(([\s\S]*?)\);/gi)) latest = m[1]
  }
  return latest
}

describe('audit_events_event_type_check', () => {
  it('allows every event_type the app writes', () => {
    const check = latestEventTypeCheck()
    expect(check).not.toBe('')
    const types = writtenEventTypes()
    // Guards against the scan silently finding nothing.
    for (const known of ['EVENT_METADATA_UPDATED', 'AUTOMATION_CREATED', 'TASK_EXPIRED', 'review_accepted']) {
      expect(types.has(known)).toBe(true)
    }
    const missing = [...types].filter((t) => !check.includes(`'${t}'`)).sort()
    expect(missing).toEqual([])
  })
})
