import { describe, expect, it } from 'vitest'
import { getMcpPreset, listMcpPresets } from './presets'

describe('MCP presets', () => {
  it('includes all supported presets with default allowlists', () => {
    const presets = listMcpPresets()

    expect(presets.map((preset) => preset.id)).toEqual(expect.arrayContaining([
      'google_calendar',
      'gmail',
      'notion',
      'slack',
      'linear',
      'drive',
    ]))
    expect(getMcpPreset('google_calendar')?.defaultAllowedTools).toContain('calendar.create_event')
    expect(getMcpPreset('gmail')?.defaultAllowedTools).toContain('gmail.send_email')
    expect(getMcpPreset('notion')?.defaultAllowedTools).toContain('notion.search_pages')
    expect(getMcpPreset('slack')?.defaultAllowedTools).toContain('slack.post_message')
    expect(getMcpPreset('linear')?.defaultAllowedTools).toContain('linear.create_issue')
    expect(getMcpPreset('drive')?.defaultAllowedTools).toContain('drive.search_files')
  })

  it('returns immutable preset copies', () => {
    const preset = getMcpPreset('gmail')
    preset?.defaultAllowedTools.push('unexpected')

    expect(getMcpPreset('gmail')?.defaultAllowedTools).not.toContain('unexpected')
  })
})
