import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolNotAllowedError } from '@/lib/mcp/client'
import { getMcpPreset } from '@/lib/mcp/presets'
import {
  McpCalendarProvider,
  McpMailProvider,
  buildMcpProviders,
} from './mcpConnectorProvider'

function fakeConnection(results: Record<string, unknown> = {}, allowed: string[] = ['*']) {
  return {
    callTool: vi.fn(async (name: string) => {
      if (!allowed.includes('*') && !allowed.includes(name)) {
        throw new ToolNotAllowedError(name)
      }
      return results[name] ?? { content: [] }
    }),
  } as any
}

const RANGE = { start: new Date('2026-07-10T00:00:00Z'), end: new Date('2026-07-17T00:00:00Z') }

beforeEach(() => vi.clearAllMocks())

describe('McpCalendarProvider', () => {
  const preset = getMcpPreset('google_calendar')!

  it('TC-MCP-01: maps structuredContent events to NormalizedEvent shapes', async () => {
    const connection = fakeConnection({
      'calendar.list_events': {
        content: [],
        structuredContent: {
          events: [
            {
              id: 'g-1',
              title: 'Office hours',
              start_time: '2026-07-11T15:00:00Z',
              end_time: '2026-07-11T16:00:00Z',
            },
          ],
        },
      },
    })
    const provider = new McpCalendarProvider('mcp:conn-1', connection, preset)

    const events = await provider.listEvents(RANGE)

    expect(connection.callTool).toHaveBeenCalledWith(
      'calendar.list_events',
      expect.objectContaining({ start: RANGE.start.toISOString(), end: RANGE.end.toISOString() }),
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ title: 'Office hours' })
  })

  it('TC-MCP-02: falls back to parsing JSON text content', async () => {
    const connection = fakeConnection({
      'calendar.list_events': {
        content: [
          {
            type: 'text',
            text: JSON.stringify([
              { id: 'g-2', title: 'Lab', start_time: '2026-07-12T15:00:00Z', end_time: '2026-07-12T17:00:00Z' },
            ]),
          },
        ],
      },
    })
    const provider = new McpCalendarProvider('mcp:conn-1', connection, preset)

    const events = await provider.listEvents(RANGE)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ title: 'Lab' })
  })

  it('TC-MCP-03: unparseable results degrade to an empty list, not a throw', async () => {
    const connection = fakeConnection({
      'calendar.list_events': { content: [{ type: 'text', text: 'not json' }] },
    })
    const provider = new McpCalendarProvider('mcp:conn-1', connection, preset)

    await expect(provider.listEvents(RANGE)).resolves.toEqual([])
  })

  it('TC-MCP-04: a disallowed tool surfaces the typed ToolNotAllowedError', async () => {
    const connection = fakeConnection({}, ['calendar.create_event'])
    const provider = new McpCalendarProvider('mcp:conn-1', connection, preset)

    await expect(provider.listEvents(RANGE)).rejects.toBeInstanceOf(ToolNotAllowedError)
  })
})

describe('McpMailProvider', () => {
  const preset = getMcpPreset('gmail')!

  it('TC-MCP-05: maps message results and creates drafts through mapped tools', async () => {
    const connection = fakeConnection({
      'gmail.search_messages': {
        content: [],
        structuredContent: {
          messages: [{ id: 'm-1', subject: 'Exam moved', from: 'prof@fau.edu', snippet: '…', received_at: null }],
        },
      },
      'gmail.create_draft': { content: [], structuredContent: { draftId: 'd-1' } },
    })
    const provider = new McpMailProvider('mcp:conn-2', connection, preset)

    const messages = await provider.searchMessages('exam', 5)
    const draft = await provider.createDraft({ to: ['prof@fau.edu'], subject: 'Re', body: 'ok' })

    expect(messages[0]).toMatchObject({ id: 'm-1', subject: 'Exam moved' })
    expect(draft).toEqual({ draftId: 'd-1' })
    expect(connection.callTool).toHaveBeenCalledWith('gmail.search_messages', { query: 'exam', limit: 5 })
  })
})

describe('buildMcpProviders (capability leak guard)', () => {
  it('TC-MCP-06: a mail-only preset yields no calendar provider and vice versa', () => {
    const connection = fakeConnection()
    const gmail = buildMcpProviders('mcp:conn-2', connection, getMcpPreset('gmail')!)
    const calendar = buildMcpProviders('mcp:conn-1', connection, getMcpPreset('google_calendar')!)

    expect(gmail.mail).not.toBeNull()
    expect(gmail.calendar).toBeNull()
    expect(calendar.calendar).not.toBeNull()
    expect(calendar.mail).toBeNull()
  })
})
