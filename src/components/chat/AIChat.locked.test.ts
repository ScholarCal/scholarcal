import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const chat = readFileSync('src/components/chat/AIChat.tsx', 'utf8')
describe('Locked assistant web bindings', () => {
  it('AST-055/056 requires a decision for each clash and submits the choices together', () => {
    expect(chat).toContain('workflow.clashes?.map')
    expect(chat).toContain('choices[c.index] === undefined')
    expect(chat).toContain('...confirmAllRequestBody(scheduleAnyway), decisions')
    expect(chat).toContain('<ClashCard')
    expect(readFileSync('src/components/chat/ClashCard.tsx', 'utf8')).toContain('Reschedule{slot')
  })
  it('uses the same clash controls for unconfirmed paired notifications', () => {
    const bell = readFileSync('src/components/notifications/NotificationBell.tsx', 'utf8')
    expect(bell).toContain("item.payload?.kind === 'paired_clash' && !item.payload.restoreId && !item.payload.confirmed")
    expect(bell).toContain('<ClashCard description={item.body} onConfirm={() => void markAsRead(item.id)}')
    expect(bell).not.toContain('/api/notifications/paired-restore')
    expect(chat).not.toContain('pairedReschedule')
  })
  it('AST-057 exposes the persisted switch', () => {
    const settings = readFileSync('src/components/settings/GeneralSettings.tsx', 'utf8')
    expect(settings).toContain('Schedule over clashes')
    expect(settings).toContain('settings.scheduling?.scheduleOverClashes ?? false')
  })
  it('AST-061/062 binds inline and polled results to the receipt and restores without replay', () => {
    expect(chat).toContain('revealSteps(workflow.steps.length, setShown)')
    expect(chat).toContain('workflow.steps.slice(0, reveal ? shown : undefined)')
    expect(chat.match(/appendWorkflow\(msg, wf\)/g)).toHaveLength(2)
    expect(chat.match(/appendWorkflow\(msg, updated\)/g)).toHaveLength(2)
    expect(chat).toContain('snapshot ? { workflow: snapshot }')
    expect(chat).toContain('workflowReceipt(m.metadata?.workflow)')
    expect(chat).toContain('display: wf ? <>{m.content}<WorkflowProgressCard workflow={wf} readOnly />')
  })
})
