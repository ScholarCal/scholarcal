import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(
  new URL('../../supabase/migrations_archive/20260720200000_expand_workflow_conflict_status.sql', import.meta.url),
  'utf8',
)

describe('workflow conflict status migration', () => {
  it('allows the conflict pause state on both workflows and steps', () => {
    expect(sql).toMatch(/ADD CONSTRAINT workflows_status_check[\s\S]*'awaiting_conflict_resolution'/i)
    expect(sql).toMatch(/ADD CONSTRAINT workflow_steps_status_check[\s\S]*'awaiting_conflict_resolution'/i)
  })
})
