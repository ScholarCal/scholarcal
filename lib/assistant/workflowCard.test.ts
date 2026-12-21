import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
vi.mock('../../src/components/billing/PlanLimitNotice', () => ({}))
vi.mock('../../src/components/notifications/InvitationInbox', () => ({}))
vi.mock('../../src/components/robot/RobotFace', () => ({}))
// @ts-expect-error The test-only Vite transform exposes this private component.
import { WorkflowProgressCard } from '../../src/components/chat/AIChat.tsx?workflow-card'

it('AST-074 renders only the first inline result initially, but the full restored receipt', () => {
  const workflow = {
    workflowId: 'inline', status: 'completed',
    steps: Array.from({ length: 50 }, (_, i) => ({
      id: String(i), step_order: i, action: 'create_event', status: 'completed',
      params: { title: 'Activity #' + (i + 1), date: '2032-01-15' },
    })),
  }
  const render = (reveal: boolean) => renderToStaticMarkup(createElement(WorkflowProgressCard, { workflow, readOnly: true, reveal }))
  expect(render(true).match(/Activity #\d+/g)).toEqual(['Activity #1'])
  expect(render(false).match(/Activity #\d+/g)).toEqual(workflow.steps.map(s => s.params.title))
})
