/**
 * Settings for Google's MCP servers (SEC-015).
 *
 * GOOGLE_AGENT_MCP_MODE decides what an agent-driven Google call does:
 *  - off (default): every call uses the REST client, exactly as before.
 *  - prefer: agent calls use Google's MCP servers when the owner has granted
 *    the agent client; otherwise they fall back to REST.
 *  - require: agent calls never use REST. Without an agent grant they fail
 *    with GOOGLE_AGENT_CONSENT_REQUIRED, which the UI turns into a reconnect.
 *
 * The agent OAuth client is a second Google OAuth client with "Use this client
 * for an AI-powered agent" turned on. It is separate from GOOGLE_CLIENT_ID,
 * which keeps serving sync and owner-driven features. Its tokens are stored
 * encrypted under GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY.
 */
export type GoogleAgentMcpMode = 'off' | 'prefer' | 'require'

export const GOOGLE_AGENT_CONNECT_URL = '/api/integrations/google/agent/connect'

export const GOOGLE_CALENDAR_MCP_ENDPOINT = 'https://calendarmcp.googleapis.com/mcp/v1'
export const GOOGLE_GMAIL_MCP_ENDPOINT = 'https://gmailmcp.googleapis.com/mcp/v1'

export function googleAgentMcpMode(env: Record<string, string | undefined> = process.env): GoogleAgentMcpMode {
  const raw = env.GOOGLE_AGENT_MCP_MODE?.trim().toLowerCase()
  if (raw !== 'prefer' && raw !== 'require') return 'off'
  // Without the agent client there is nothing to grant, and without the key
  // its tokens could not be stored encrypted (SEC-002), so the mode cannot apply.
  if (!env.GOOGLE_AGENT_CLIENT_ID?.trim() || !env.GOOGLE_AGENT_CLIENT_SECRET?.trim()) return 'off'
  if (!env.GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY?.trim()) return 'off'
  return raw
}

export function googleAgentClientCredentials(env: Record<string, string | undefined> = process.env): { clientId: string; clientSecret: string } | null {
  const clientId = env.GOOGLE_AGENT_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_AGENT_CLIENT_SECRET?.trim()
  return clientId && clientSecret ? { clientId, clientSecret } : null
}
