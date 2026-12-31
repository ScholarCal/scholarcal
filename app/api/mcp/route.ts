import {enabled,challenge} from '@/lib/mcpOAuth/config'
import { NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { cleanConversationLabel } from '@/lib/devices/presence'
import {
  createScholarCalHttpClient,
  createScholarCalMcpServer,
} from '@/packages/scholarcal-mcp-tools/src'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID, X-ScholarCal-Conversation',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version, MCP-Session-Id',
}

function internalApiBase(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (configured) return configured.replace(/\/$/, '')
  if (process.env.NODE_ENV !== 'production') {
    const origin = new URL(request.url).origin
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) return origin
  }
  return 'https://scholarcal.com'
}

async function handleMcpRequest(request: Request) {
  const authorization = request.headers.get('authorization') ?? ''
  const key = await validateApiKeyFromHeader(createAdminClient(), authorization)
  if (!key) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, {
      status: 401,
      headers: enabled()? {...corsHeaders, 'WWW-Authenticate':challenge(request,!!authorization),'Access-Control-Expose-Headers':corsHeaders['Access-Control-Expose-Headers']+', WWW-Authenticate'}:corsHeaders,
    })
  }
  if (!key.scopes.some((scope) => scope === '*' || scope === 'agent:read' || scope === 'agent:write')) {
    return NextResponse.json({ error: 'An agent:read or agent:write scope is required' }, {
      status: 403,
      headers: corsHeaders,
    })
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  const server = createScholarCalMcpServer(createScholarCalHttpClient({
    baseUrl: internalApiBase(request),
    apiKey: authorization.slice('Bearer '.length),
    // DEV-022: chats behind one machine connection are told apart by label.
    conversationLabel: cleanConversationLabel(request.headers.get('x-scholarcal-conversation')),
  }), enabled())
  await server.connect(transport)
  const response = await transport.handleRequest(request)
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(corsHeaders)) headers.set(name, value)
  return new Response(response.body, { status: response.status, headers })
}

export const GET = handleMcpRequest
export const POST = handleMcpRequest
export const DELETE = handleMcpRequest

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders })
}
