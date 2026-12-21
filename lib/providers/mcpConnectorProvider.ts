/**
 * MCP-backed providers: adapt a remote MCP server (via McpConnection) into
 * the same capability-scoped interfaces native integrations implement.
 *
 * Capability boundary: providers are only constructed for capabilities the
 * preset declares, so a Gmail connection can never be handed out as a
 * CalendarProvider (and vice versa). Allowlist enforcement lives in
 * McpConnection — a disallowed tool surfaces as ToolNotAllowedError.
 *
 * Result mapping is defensive: prefer structuredContent, fall back to JSON
 * text content, and degrade to empty results rather than trusting a remote
 * server's shape.
 */

import type { McpConnection, McpToolResult } from '@/lib/mcp/client'
import type { McpPreset } from '@/lib/mcp/presets'
import type { NormalizedEvent } from '@/lib/integrations/types'
import type {
  CalendarProvider,
  MailDraftInput,
  MailMessageSummary,
  MailProvider,
} from './types'

function extractPayload(result: McpToolResult, key: string): unknown[] {
  const structured = result.structuredContent as Record<string, unknown> | unknown[] | undefined
  if (Array.isArray(structured)) return structured
  if (structured && Array.isArray((structured as Record<string, unknown>)[key])) {
    return (structured as Record<string, unknown>)[key] as unknown[]
  }

  const firstText = (result.content ?? []).find(
    (item) => item.type === 'text' && typeof item.text === 'string',
  )
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText.text as string)
      if (Array.isArray(parsed)) return parsed
      if (parsed && Array.isArray(parsed[key])) return parsed[key]
    } catch {
      return []
    }
  }
  return []
}

function extractValue(result: McpToolResult, key: string): unknown {
  const structured = result.structuredContent as Record<string, unknown> | undefined
  if (structured && key in structured) return structured[key]

  const firstText = (result.content ?? []).find(
    (item) => item.type === 'text' && typeof item.text === 'string',
  )
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText.text as string)
      if (parsed && typeof parsed === 'object' && key in parsed) return parsed[key]
    } catch {
      return null
    }
  }
  return null
}

function toNormalizedEvent(raw: unknown): NormalizedEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const startTime = row.start_time ?? row.startTime ?? row.start
  const endTime = row.end_time ?? row.endTime ?? row.end
  if (typeof startTime !== 'string' || typeof endTime !== 'string') return null
  return {
    externalId: String(row.id ?? row.external_id ?? `${startTime}|${row.title ?? ''}`),
    title: String(row.title ?? row.summary ?? 'Untitled'),
    description: typeof row.description === 'string' ? row.description : null,
    location: typeof row.location === 'string' ? row.location : null,
    startTime,
    endTime,
    allDay: Boolean(row.all_day ?? row.allDay ?? false),
  } as unknown as NormalizedEvent
}

export class McpCalendarProvider implements CalendarProvider {
  constructor(
    readonly id: string,
    private readonly connection: McpConnection,
    private readonly preset: McpPreset,
  ) {}

  async listEvents(range: { start: Date; end: Date }): Promise<NormalizedEvent[]> {
    const tool = this.preset.toolMappings.listEvents
    if (!tool) return []

    const result = await this.connection.callTool(tool, {
      start: range.start.toISOString(),
      end: range.end.toISOString(),
    })

    return extractPayload(result, 'events')
      .map(toNormalizedEvent)
      .filter((event): event is NormalizedEvent => event !== null)
  }
}

function toMailSummary(raw: unknown): MailMessageSummary | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (row.id == null) return null
  return {
    id: String(row.id),
    subject: typeof row.subject === 'string' ? row.subject : null,
    from: typeof row.from === 'string' ? row.from : null,
    snippet: typeof row.snippet === 'string' ? row.snippet : null,
    received_at: typeof row.received_at === 'string' ? row.received_at : null,
  }
}

export class McpMailProvider implements MailProvider {
  constructor(
    readonly id: string,
    private readonly connection: McpConnection,
    private readonly preset: McpPreset,
  ) {}

  async searchMessages(query: string, limit = 10): Promise<MailMessageSummary[]> {
    const tool = this.preset.toolMappings.searchMessages
    if (!tool) return []

    const result = await this.connection.callTool(tool, { query, limit })
    return extractPayload(result, 'messages')
      .map(toMailSummary)
      .filter((message): message is MailMessageSummary => message !== null)
  }

  async createDraft(input: MailDraftInput): Promise<{ draftId: string | null }> {
    const tool = this.preset.toolMappings.createDraft
    if (!tool) return { draftId: null }

    const result = await this.connection.callTool(tool, {
      to: input.to,
      subject: input.subject,
      body: input.body,
    })
    const draftId = extractValue(result, 'draftId') ?? extractValue(result, 'draft_id')
    return { draftId: draftId != null ? String(draftId) : null }
  }
}

export type McpProviderSet = {
  calendar: McpCalendarProvider | null
  mail: McpMailProvider | null
}

/** Construct only the providers the preset's capabilities permit. */
export function buildMcpProviders(
  id: string,
  connection: McpConnection,
  preset: McpPreset,
): McpProviderSet {
  return {
    calendar: preset.capabilities.includes('calendar')
      ? new McpCalendarProvider(id, connection, preset)
      : null,
    mail: preset.capabilities.includes('mail')
      ? new McpMailProvider(id, connection, preset)
      : null,
  }
}
