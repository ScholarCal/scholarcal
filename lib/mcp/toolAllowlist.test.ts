import { describe, expect, it } from 'vitest'
import { filterTools, isToolAllowed } from './toolAllowlist'

describe('MCP tool allowlist', () => {
  const tools = [
    { name: 'calendar.create_event' },
    { name: 'calendar.list_availability' },
    { name: 'gmail.send_email' },
  ]

  it('denies every tool when the allowlist is empty', () => {
    expect(isToolAllowed('calendar.create_event', [])).toBe(false)
    expect(filterTools(tools, [])).toEqual([])
  })

  it('allows every tool with explicit wildcard', () => {
    expect(isToolAllowed('gmail.send_email', ['*'])).toBe(true)
    expect(filterTools(tools, ['*'])).toEqual(tools)
  })

  it('allows exact tool names only', () => {
    expect(isToolAllowed('calendar.create_event', ['calendar.create_event'])).toBe(true)
    expect(isToolAllowed('calendar.delete_event', ['calendar.create_event'])).toBe(false)
    expect(filterTools(tools, ['calendar.list_availability'])).toEqual([
      { name: 'calendar.list_availability' },
    ])
  })
})
