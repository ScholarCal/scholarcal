import { describe, expect, it } from 'vitest'
import { authorizeMcpToolCall } from './dispatch'

const connection = {
  id: 'conn-1', user_id: 'user-1', name: 'Slack', server_url: 'https://mcp.example.com',
  transport: 'streamable_http' as const, auth_type: 'none' as const,
  allowed_tools: ['slack.search_messages'], status: 'active' as const, last_connected_at: null,
}

describe('authorizeMcpToolCall', () => {
  it('accepts an active owned and allowlisted call', () => {
    expect(authorizeMcpToolCall(connection, 'user-1', 'slack.search_messages')).toEqual({ ok: true })
  })

  it('fails closed for another user, inactive connection, or denied tool', () => {
    expect(authorizeMcpToolCall(connection, 'user-2', 'slack.search_messages')).toMatchObject({ ok: false })
    expect(authorizeMcpToolCall({ ...connection, status: 'inactive' }, 'user-1', 'slack.search_messages')).toMatchObject({ ok: false })
    expect(authorizeMcpToolCall(connection, 'user-1', 'slack.post_message')).toMatchObject({ ok: false })
  })
})
