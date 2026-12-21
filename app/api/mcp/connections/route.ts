import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createMcpConnection, listMcpConnections } from '@/lib/mcp/connections'
import { createAdminClient } from '@/lib/supabase/admin'
import { deleteMcpSecret, storeMcpBearerSecret } from '@/lib/mcp/secrets'
import { validateMcpServerUrl } from '@/lib/mcp/urlSafety'

export const dynamic = 'force-dynamic'

const createConnectionSchema = z.object({
  name: z.string().trim().min(1),
  server_url: z.string().url(),
  transport: z.literal('streamable_http').optional(),
  auth_type: z.enum(['none', 'bearer', 'oauth']).optional(),
  bearer_token: z.string().min(1).max(8192).optional(),
  allowed_tools: z.array(z.string().min(1)).optional(),
  preset_id: z.enum(['google_calendar', 'gmail', 'notion', 'slack', 'linear', 'drive']).nullable().optional(),
}).superRefine((value, ctx) => {
  if (value.auth_type === 'bearer' && !value.bearer_token) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bearer_token'], message: 'Bearer token is required' })
  }
})

async function getAuthedSupabase() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) return { supabase, userId: null }
  return { supabase, userId: user.id }
}

export async function GET(_req: Request) {
  try {
    const { supabase, userId } = await getAuthedSupabase()
    if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const connections = await listMcpConnections(supabase, userId)
    return NextResponse.json({ connections })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to list MCP connections'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const { supabase, userId } = await getAuthedSupabase()
    if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const body = await req.json().catch(() => null)
    const parsed = createConnectionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
    }

    const safeUrl = validateMcpServerUrl(parsed.data.server_url, { allowLocalhost: process.env.NODE_ENV !== 'production' })
    if (!safeUrl.ok) return NextResponse.json({ error: safeUrl.error }, { status: 400 })

    const { bearer_token: bearerToken, ...input } = parsed.data
    let secretId: string | null = null
    try {
      if (input.auth_type === 'bearer' && bearerToken) {
        secretId = await storeMcpBearerSecret(createAdminClient(), userId, bearerToken)
      }
      const connection = await createMcpConnection(supabase, userId, {
        ...input,
        auth_secret_id: secretId,
      })
      return NextResponse.json({ connection }, { status: 201 })
    } catch (error) {
      if (secretId) await deleteMcpSecret(createAdminClient(), userId, secretId).catch(() => {})
      throw error
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create MCP connection'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
