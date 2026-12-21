import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EXECUTABLE_WORKFLOW_ACTIONS } from './actions'
import { TRUST_DEFAULTS } from './trustDefaults'
import { workflowStepSchema } from '@/lib/scheduling/schema'

/**
 * Guards the drift that broke a real request.
 *
 * "move the quiz and exam up" planned an `update_event` step. The Zod enum
 * accepted it, the workflow was shown to the user, the user confirmed it, and
 * only then did the orchestrator report "No executor for action: update_event".
 * Seven of the fourteen accepted actions had no executor.
 */

describe('workflow action registry', () => {
  it('accepts every executable action as a workflow step', () => {
    for (const action of EXECUTABLE_WORKFLOW_ACTIONS) {
      const parsed = workflowStepSchema.safeParse({ action, params: {} })
      expect(parsed.success, `${action} should be a valid step`).toBe(true)
    }
  })

  it('rejects top-level intents and unimplemented actions as workflow steps', () => {
    // study_blocks is its own intent, handled by the assistant route; task_* is
    // declared in WorkflowAction but implemented nowhere.
    for (const action of ['study_blocks', 'task_create', 'task_schedule_block', 'task_complete']) {
      const parsed = workflowStepSchema.safeParse({ action, params: {} })
      expect(parsed.success, `${action} should not be a valid step`).toBe(false)
    }
  })

  it('allows study_plan as a step so hours-by-deadline can mix with timed events', () => {
    // "6-7 hours of CEN homework by Sunday ... stats exam 6-8pm today" is one
    // message needing both kinds of step; as a top-level intent only, study_plan
    // could handle one item per turn.
    expect(
      workflowStepSchema.safeParse({
        action: 'study_plan',
        params: { subject: 'CEN Homework', due_date_iso: '2026-08-02', estimated_hours: 6.5 },
      }).success,
    ).toBe(true)
  })

  it('can express the request that failed: update_event and cancel_event', () => {
    expect(
      workflowStepSchema.safeParse({
        action: 'update_event',
        params: { id: 'e1', start_time: '11:00', end_time: '12:00' },
      }).success,
    ).toBe(true)
    expect(workflowStepSchema.safeParse({ action: 'cancel_event', params: { id: 'e1' } }).success).toBe(true)
  })

  it('has a trust default for every executable action', () => {
    // A missing entry silently falls back to 'confirm', which would make an
    // auto-trusted action start prompting for no visible reason.
    for (const action of EXECUTABLE_WORKFLOW_ACTIONS) {
      expect(TRUST_DEFAULTS[action], `${action} needs a trust default`).toBeDefined()
    }
  })
})

describe('assistant prompt stays in sync with the registry', () => {
  const route = readFileSync(
    // The scheduling prompt text lives in lib/assistant/schedulePrompt.ts (PERF-013).
    resolve(process.cwd(), 'lib/assistant/schedulePrompt.ts'),
    'utf8',
  )
  const advertised = route
    .split('\n')
    .find((line) => line.startsWith('Actions: '))

  it('advertises an action list to the model', () => {
    expect(advertised).toBeDefined()
  })

  it('never advertises an action the orchestrator cannot execute', () => {
    const names = advertised!.trim().replace('Actions: ', '').replace(/\.$/, '').split(',').map((s) => s.trim())
    for (const name of names) {
      expect(EXECUTABLE_WORKFLOW_ACTIONS as readonly string[]).toContain(name)
    }
  })

  it('tells the model study_plan and study_blocks are not workflow steps', () => {
    expect(route).toContain('study_plan and study_blocks are NOT workflow steps')
  })
})
