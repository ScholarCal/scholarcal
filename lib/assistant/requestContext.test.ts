import { describe, expect, it } from 'vitest'
import { AssistantAttachmentContext, boundAssistantHistory, MAX_ASSISTANT_HISTORY_CHARS } from './requestContext'

describe('complete assistant reference context', () => {
  it('keeps a semester checklist past the former 8,000-character cutoff on follow-up', () => {
    const checklist = 'MATH and CHEMISTRY details '.repeat(400) + '\nPET Module 13 due December 7. Tactical final exam due December 13.'
    const result = boundAssistantHistory([{ role: 'user', content: checklist }, { role: 'assistant', content: 'Use all-day events where times are missing?' }])
    expect(result[0].content).toBe(checklist)
    expect(result[0].content).toContain('Tactical final exam due December 13.')
  })

  it('bounds the conversation by dropping whole older turns, never document suffixes', () => {
    const history = Array.from({ length: 24 }, (_, index) => ({ role: 'user' as const, content: `${index}:` + 'x'.repeat(10_000) }))
    const bounded = boundAssistantHistory(history)
    expect(bounded.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(MAX_ASSISTANT_HISTORY_CHARS)
    expect(bounded.at(-1)).toEqual(history.at(-1))
    for (const item of bounded) expect(history).toContainEqual(item)
  })

  it('keeps file facts through clarification and confirmation only in the same chat', () => {
    const context = new AssistantAttachmentContext()
    context.set('chat-a', 'Physics final: December 13')
    expect(context.get('chat-a')).toBe('Physics final: December 13')
    expect(context.get('chat-a')).toBe('Physics final: December 13')
    expect(context.get('chat-b')).toBeUndefined()
    context.set('chat-a', 'Replacement syllabus: December 14')
    expect(context.get('chat-a')).toBe('Replacement syllabus: December 14')
    context.clear()
    expect(context.get('chat-a')).toBeUndefined()
  })
})
