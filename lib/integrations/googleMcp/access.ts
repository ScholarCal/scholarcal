import { createAdminClient } from '@/lib/supabase/admin'
import { matchesConnectedGoogleAccount } from './account'
import { GoogleCalendarMcp } from './calendar'
import { McpGmailMailbox } from './gmail'
import { GoogleAgentTokens, SupabaseGoogleAgentGrantRepository, type GoogleAgentGrantRepository } from './agentGrant'
import { GOOGLE_AGENT_CONNECT_URL, GOOGLE_CALENDAR_MCP_ENDPOINT, GOOGLE_GMAIL_MCP_ENDPOINT, googleAgentMcpMode } from './config'
import { currentAgentFeature, type AgentFeature } from './origin'
import { GoogleMcpTransport } from './transport'

/**
 * Which client an agent-driven Google call must use (SEC-015).
 *
 * `rest` keeps today's path: the call is the owner's own, the mode is off, or
 * the mode is prefer and the owner has not granted the agent client yet.
 * `mcp` hands back Calendar and Gmail clients for Google's MCP servers.
 * In require mode a missing grant throws GoogleAgentConsentRequiredError, so
 * an agent never falls back to REST once enforcement starts.
 */
export type GoogleAgentAccess =
  | { via: 'rest' }
  | { via: 'mcp'; feature: AgentFeature; calendar: GoogleCalendarMcp; gmail: McpGmailMailbox; scopes: string[] }

export class GoogleAgentConsentRequiredError extends Error {
  readonly code = 'GOOGLE_AGENT_CONSENT_REQUIRED'
  readonly reconnectUrl = GOOGLE_AGENT_CONNECT_URL
  constructor() {
    super('Ask ScholarCal needs a new Google permission before it can use your calendar or email. Refresh your Google permissions, then grant Ask ScholarCal access with the same Google account in Settings → Integrations.')
    this.name = 'GoogleAgentConsentRequiredError'
  }
}

export type GoogleAgentAccessDeps = {
  grants?: GoogleAgentGrantRepository
  verifyAccount?: (userId: string, accessToken: string) => Promise<boolean>
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
}

export async function resolveGoogleAgentAccess(userId: string, deps: GoogleAgentAccessDeps = {}): Promise<GoogleAgentAccess> {
  const feature = currentAgentFeature()
  if (!feature) return { via: 'rest' }
  const env = deps.env ?? process.env
  const mode = googleAgentMcpMode(env)
  if (mode === 'off') return { via: 'rest' }

  const grants = deps.grants ?? new SupabaseGoogleAgentGrantRepository(createAdminClient() as any)
  const grant = await grants.find(userId)
  if (!grant || grant.status === 'revoked' || (!grant.accessToken && !grant.refreshToken)) {
    if (mode === 'require') throw new GoogleAgentConsentRequiredError()
    return { via: 'rest' }
  }

  const tokens = new GoogleAgentTokens(grant, grants, deps.fetchImpl ?? fetch, env)
  const verifyAccount = deps.verifyAccount ?? ((id, token) =>
    matchesConnectedGoogleAccount(createAdminClient(), id, token, deps.fetchImpl))
  let verifiedToken: string | undefined
  const getVerifiedToken = async (force = false) => {
    const token = await tokens.accessToken({ force }).catch(rethrowConsent)
    if (token !== verifiedToken) {
      if (!(await verifyAccount(userId, token))) throw new GoogleAgentConsentRequiredError()
      verifiedToken = token
    }
    return token
  }
  await getVerifiedToken()
  const transport = (endpoint: string) => new GoogleMcpTransport({
    endpoint,
    fetchImpl: deps.fetchImpl,
    accessToken: () => getVerifiedToken(),
    refreshAccessToken: () => getVerifiedToken(true),
  })
  return {
    via: 'mcp',
    feature,
    calendar: new GoogleCalendarMcp(transport(GOOGLE_CALENDAR_MCP_ENDPOINT)),
    gmail: new McpGmailMailbox(transport(GOOGLE_GMAIL_MCP_ENDPOINT)),
    scopes: grant.scopes,
  }
}

function rethrowConsent(error: unknown): never {
  if (error instanceof Error && error.message === 'GOOGLE_AGENT_CONSENT_REQUIRED') throw new GoogleAgentConsentRequiredError()
  throw error
}
