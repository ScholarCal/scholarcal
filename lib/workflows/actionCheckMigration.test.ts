import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EXECUTABLE_WORKFLOW_ACTIONS } from './actions'

// AST-078: every action the planner may emit must also pass the database's
// workflow_steps_action_check, or the step insert fails after the owner confirms
// (seen on "move these events to ScholarCal Social", which plans relocate_events).
// The constraint that applies is the last one any migration adds, in file order.
const dir = join(fileURLToPath(new URL('../../', import.meta.url)), 'supabase/migrations')

function latestActionCheck(): string {
  let latest = ''
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8')
    for (const m of sql.matchAll(/ADD CONSTRAINT\s+"?workflow_steps_action_check"?\s+CHECK\s*\(([\s\S]*?)\);/gi)) latest = m[1]
  }
  return latest
}

describe('workflow_steps_action_check', () => {
  it('allows every executable workflow action', () => {
    const check = latestActionCheck()
    expect(check).not.toBe('')
    const missing = EXECUTABLE_WORKFLOW_ACTIONS.filter((a) => !check.includes(`'${a}'`))
    expect(missing).toEqual([])
  })
})
