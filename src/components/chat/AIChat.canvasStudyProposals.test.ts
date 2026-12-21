import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'src/components/chat/AIChat.tsx'), 'utf8')

describe('AIChat Canvas study proposal integration', () => {
  it('ACC-PLN-003: loads task-backed proposals instead of reading raw Canvas events', () => {
    expect(source).toContain('/api/study/assignment-proposals?days_ahead=14&max_blocks=5')
    expect(source).toContain('setPendingBlocks(blocks)')
    expect(source).toContain('<StudyPlanSummary blocks={blocks} />')
    expect(source).not.toContain('/api/integrations/canvas/events?startDate=')
  })

  it('ACC-PLN-003: confirms through the shared request builder and never during proposal loading', () => {
    expect(source).toContain('buildStudyBlockConfirmationRequest(block)')
    expect(source).toContain('if (!succeeded && block.task_id)')
    const proactiveSection = source.slice(
      source.indexOf('Proactive study suggestions: load task-backed Canvas proposals'),
      source.indexOf('Persistent history: save a message'),
    )
    expect(proactiveSection).not.toContain("method: 'POST'")
  })
})
