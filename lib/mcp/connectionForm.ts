import { getMcpPreset, type McpPresetId } from './presets'

export type McpConnectionFormValues = {
  preset_id: McpPresetId
  name: string
  server_url: string
  auth_type: 'none' | 'bearer'
  bearer_token: string
  allowed_tools: string[]
}

export function formFromPreset(id: McpPresetId): McpConnectionFormValues {
  const preset = getMcpPreset(id)
  if (!preset) throw new Error(`Unknown MCP preset: ${id}`)
  return {
    preset_id: id,
    name: preset.label,
    server_url: '',
    auth_type: 'none',
    bearer_token: '',
    allowed_tools: [...preset.defaultAllowedTools],
  }
}

export function toggleAllowedTool(current: string[], tool: string, enabled: boolean): string[] {
  const next = new Set(current)
  if (enabled) next.add(tool)
  else next.delete(tool)
  return [...next]
}
