import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import {
  deleteMcpConnection,
  getMcpConnection,
  updateMcpConnection,
  type UpdateMcpConnectionInput,
} from '@/lib/mcp/connections'
import { createAdminClient } from '@/lib/supabase/admin'
import { deleteMcpSecret, getMcpConnectionSecretId, storeMcpBearerSecret } from '@/lib/mcp/secrets'
import { validateMcpServerUrl } from '@/lib/mcp/urlSafety'

export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ id: string }> | { id: string }
}

const updateConnectionSchema = z.object({
  name: z.string().trim().min(1).optional(),
  server_url: z.string().url().optional(),
  transport: z.literal('streamable_http').optional(),
  auth_type: z.enum(['none', 'bearer', 'oauth']).optional(),
  bearer_token: z.string().min(1).max(8192).optional(),
  allowed_tools: z.array(z.string().min(1)).optional(),
  status: z.enum(['active', 'inactive', 'error']).optional(),
}).refine((value) => Object.keys(value).length > 0, {
  message: 'At least one field is required',
})

async function routeParams(context: RouteContext): Promise<{ id: string }> {
  return await Promise.resolve(context.params)
}

async function getAuthedSupabase() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) return { supabase, userId: null }
  return { supabase, userId: user.id }
}

export async function GET(_req: Request, context: RouteContext) {
  try {
    const { supabase, userId } = await getAuthedSupabase()
    if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const { id } = await routeParams(context)
    const connection = await getMcpConnection(supabase, userId, id)
    if (!connection) return NextResponse.json({ error: 'MCP connection not found' }, { status: 404 })

    return NextResponse.json({ connection })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to get MCP connection'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  try {
    const { supabase, userId } = await getAuthedSupabase()
    if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const body = await req.json().catch(() => null)
    const parsed = updateConnectionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
    }

    const { id } = await routeParams(context)
    if (parsed.data.server_url) {
      const safeUrl = validateMcpServerUrl(parsed.data.server_url, { allowLocalhost: process.env.NODE_ENV !== 'production' })
      if (!safeUrl.ok) return NextResponse.json({ error: safeUrl.error }, { status: 400 })
    }

    const { bearer_token: bearerToken, ...parsedInput } = parsed.data
    const input: UpdateMcpConnectionInput = { ...parsedInput }
    if (bearerToken) {
      const admin = createAdminClient()
      const existingSecretId = await getMcpConnectionSecretId(admin, userId, id)
      input.auth_secret_id = await storeMcpBearerSecret(admin, userId, bearerToken, existingSecretId)
      input.auth_type = 'bearer'
    }
    const connection = await updateMcpConnection(supabase, userId, id, input)
    return NextResponse.json({ connection })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update MCP connection'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function DELETE(_req: Request, context: RouteContext) {
  try {
    const { supabase, userId } = await getAuthedSupabase()
    if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const { id } = await routeParams(context)
    const admin = createAdminClient()
    const secretId = await getMcpConnectionSecretId(admin, userId, id)
    await deleteMcpConnection(supabase, userId, id)
    await deleteMcpSecret(admin, userId, secretId)
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete MCP connection'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
