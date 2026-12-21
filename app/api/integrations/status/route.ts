import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { hasGmailReadScope, hasGmailScope, hasMicrosoftMailReadScope, hasMicrosoftMailScope } from '@/lib/integrations/scopeCheck'
import { GOOGLE_AGENT_CONNECT_URL, googleAgentMcpMode } from '@/lib/integrations/googleMcp/config'
import { canUseGmailInbox } from '@/lib/integrations/inboxAccess'

function describeCapabilities(provider: string, scopes: string[] | null) {
  if (provider === 'google') return { mailSend: hasGmailScope(scopes), mailRead: hasGmailReadScope(scopes) }
  if (provider === 'microsoft') return { mailSend: hasMicrosoftMailScope(scopes), mailRead: hasMicrosoftMailReadScope(scopes) }
  return null
}

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data: rows, error } = await supabase
    .from('calendar_integrations')
    .select('provider, status, last_sync_at, user_email, canvas_domain, scopes')
    .eq('user_id', user.id)

  if (error) {
    return NextResponse.json(
      { error: 'Failed to query integrations', detail: error.message },
      { status: 500 }
    )
  }

  const connections = (rows ?? []).map((row: Record<string, unknown>) => ({
    provider: row.provider,
    status: row.status,
    lastSyncAt: row.last_sync_at,
    email: row.user_email ?? null,
    // Not a secret, and it saves the user retyping their school on reconnect.
    canvasDomain: row.canvas_domain ?? null,
    // Granted OAuth scopes are not secret; the UI uses them to offer
    // "grant Gmail sending" instead of failing later with a missing-scope error.
    capabilities: describeCapabilities(String(row.provider), Array.isArray(row.scopes) ? (row.scopes as string[]) : null),
  }))

  // inboxBeta: whether this user may use inbox features (SEC-009). The UI hides
  // inbox entry points when false; sending and drafting mail are unaffected.
  return NextResponse.json({
    connections,
    capabilities: { inboxBeta: canUseGmailInbox(user) },
    googleAgentConnectUrl: googleAgentMcpMode() === 'off' ? null : GOOGLE_AGENT_CONNECT_URL,
  })
}
