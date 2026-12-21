import { describe, expect, it } from 'vitest'
import { formFromPreset, toggleAllowedTool } from './connectionForm'

describe('MCP connection form helpers', () => {
  it('maps a preset to initial form values', () => {
    expect(formFromPreset('slack')).toMatchObject({
      preset_id: 'slack',
      name: 'Slack MCP',
      allowed_tools: expect.arrayContaining(['slack.post_message']),
    })
  })

  it('toggles tools without duplicates or mutation', () => {
    const original = ['a']
    expect(toggleAllowedTool(original, 'b', true)).toEqual(['a', 'b'])
    expect(toggleAllowedTool(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(original).toEqual(['a'])
  })
})
