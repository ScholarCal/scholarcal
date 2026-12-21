import { expect, it } from 'vitest'
import { starters, actionFor, smallTalk } from './shared'
import { readFileSync } from 'node:fs'
it('MKT-002 maps starters to one action and skips retrieval for greetings', () => {
  expect(starters).toHaveLength(7)
  expect(actionFor('Pricing & plans').href).toBe('/pricing')
  expect(actionFor('Teams & enterprise').href).toBe('/enterprise')
  expect(smallTalk('Hello!')).toBe(true)
  expect(smallTalk('Hello, what is available?')).toBe(false)
  const widget = readFileSync('src/components/marketing/MarketingChatWidget.tsx', 'utf8')
  expect(widget).toContain('CalendarCompanion')
  expect(widget).not.toMatch(/person|human|contact us/i)
})
