export type McpPresetCapability = 'calendar' | 'mail' | 'documents' | 'messaging' | 'projects' | 'storage'

export type McpPresetId = 'google_calendar' | 'gmail' | 'notion' | 'slack' | 'linear' | 'drive'

export type McpPreset = {
  id: McpPresetId
  label: string
  description: string
  capabilities: McpPresetCapability[]
  defaultAllowedTools: string[]
  toolMappings: Record<string, string>
}

const PRESETS: McpPreset[] = [
  {
    id: 'google_calendar',
    label: 'Google Calendar MCP',
    description: 'Maps common calendar actions to a Google Calendar MCP server.',
    capabilities: ['calendar'],
    defaultAllowedTools: [
      'calendar.list_events',
      'calendar.create_event',
      'calendar.list_availability',
      'calendar.update_event',
      'calendar.delete_event',
    ],
    toolMappings: {
      listEvents: 'calendar.list_events',
      createEvent: 'calendar.create_event',
      listAvailability: 'calendar.list_availability',
      updateEvent: 'calendar.update_event',
      deleteEvent: 'calendar.delete_event',
    },
  },
  {
    id: 'gmail',
    label: 'Gmail MCP',
    description: 'Maps mail actions to a Gmail MCP server.',
    capabilities: ['mail'],
    defaultAllowedTools: [
      'gmail.search_messages',
      'gmail.read_message',
      'gmail.send_email',
      'gmail.create_draft',
    ],
    toolMappings: {
      searchMessages: 'gmail.search_messages',
      readMessage: 'gmail.read_message',
      sendEmail: 'gmail.send_email',
      createDraft: 'gmail.create_draft',
    },
  },
  {
    id: 'notion',
    label: 'Notion MCP',
    description: 'Search, read, create, and update Notion pages.',
    capabilities: ['documents'],
    defaultAllowedTools: ['notion.search_pages', 'notion.read_page', 'notion.create_page', 'notion.update_page'],
    toolMappings: {
      searchPages: 'notion.search_pages', readPage: 'notion.read_page',
      createPage: 'notion.create_page', updatePage: 'notion.update_page',
    },
  },
  {
    id: 'slack',
    label: 'Slack MCP',
    description: 'Search Slack, read threads, and post messages or replies.',
    capabilities: ['messaging'],
    defaultAllowedTools: ['slack.search_messages', 'slack.read_thread', 'slack.post_message', 'slack.reply_thread'],
    toolMappings: {
      searchMessages: 'slack.search_messages', readThread: 'slack.read_thread',
      postMessage: 'slack.post_message', replyThread: 'slack.reply_thread',
    },
  },
  {
    id: 'linear',
    label: 'Linear MCP',
    description: 'Search, read, create, and update Linear issues.',
    capabilities: ['projects'],
    defaultAllowedTools: ['linear.search_issues', 'linear.get_issue', 'linear.create_issue', 'linear.update_issue'],
    toolMappings: {
      searchIssues: 'linear.search_issues', getIssue: 'linear.get_issue',
      createIssue: 'linear.create_issue', updateIssue: 'linear.update_issue',
    },
  },
  {
    id: 'drive',
    label: 'Google Drive MCP',
    description: 'Search, read, create, and update files in Google Drive.',
    capabilities: ['storage'],
    defaultAllowedTools: ['drive.search_files', 'drive.read_file', 'drive.create_file', 'drive.update_file'],
    toolMappings: {
      searchFiles: 'drive.search_files', readFile: 'drive.read_file',
      createFile: 'drive.create_file', updateFile: 'drive.update_file',
    },
  },
]

function clonePreset(preset: McpPreset): McpPreset {
  return {
    ...preset,
    capabilities: [...preset.capabilities],
    defaultAllowedTools: [...preset.defaultAllowedTools],
    toolMappings: { ...preset.toolMappings },
  }
}

export function listMcpPresets(): McpPreset[] {
  return PRESETS.map(clonePreset)
}

export function getMcpPreset(id: string): McpPreset | null {
  const preset = PRESETS.find((candidate) => candidate.id === id)
  return preset ? clonePreset(preset) : null
}
