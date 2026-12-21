import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// sidepanel.js reads live DOM at module load, so it has no unit harness (see
// ACC-AST-009). These pin the workflow card's contract with
// POST /api/assistant/workflow/[id] in the source instead.
const source = readFileSync(path.join(__dirname, 'sidepanel.js'), 'utf8')
const card = source.slice(source.indexOf('function showWorkflowCard'), source.indexOf('function showEmailDraft'))
const click = source.slice(source.indexOf('async function handleWorkflowButtonClick'), source.indexOf('function showWorkflowCard'))

describe('extension workflow card', () => {
  it('TC-EXT-WF-1: a step paused for approval gets Confirm and Skip, not only Cancel', () => {
    expect(card).toMatch(/awaitingStep\.status === 'awaiting_confirmation'/)
    expect(card).toContain('data-action="confirm"')
    expect(card).toContain('data-action="skip"')
  })

  it('TC-EXT-WF-2: confirm and skip send the awaiting step id the route requires', () => {
    expect(click).toMatch(/action === 'confirm' \|\| action === 'skip'/)
    expect(click).toContain('body.step_id = card.dataset.scAwaitingStepId')
  })
})
