import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getMcpConnection } from '@/lib/mcp/connections'
import { createMcpClientFromConnection } from '@/lib/mcp/client'
import { createAdminClient } from '@/lib/supabase/admin'
import { getMcpBearerToken } from '@/lib/mcp/secrets'

export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ id: string }> | { id: string }
}

async function routeParams(context: RouteContext): Promise<{ id: string }> {
  return await Promise.resolve(context.params)
}

export async function GET(_req: Request, context: RouteContext) {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { id } = await routeParams(context)
  const connection = await getMcpConnection(supabase, user.id, id)
  if (!connection) {
    return NextResponse.json({ error: 'MCP connection not found' }, { status: 404 })
  }

  const bearerToken = connection.auth_type === 'bearer'
    ? await getMcpBearerToken(createAdminClient(), user.id, connection.id)
    : undefined
  const client = createMcpClientFromConnection(connection, { bearerToken })
  try {
    await client.connect()
    const tools = await client.listAvailableTools()
    return NextResponse.json({
      tools: tools.map((tool) => ({ ...tool, allowed: connection.allowed_tools.includes('*') || connection.allowed_tools.includes(tool.name) })),
    })
  } catch (toolError) {
    const message = toolError instanceof Error ? toolError.message : 'Failed to list MCP tools'
    return NextResponse.json({ error: message }, { status: 502 })
  } finally {
    await Promise.resolve(client.close()).catch(() => {})
  }
}
