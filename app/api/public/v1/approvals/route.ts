import { NextResponse } from 'next/server'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { createApprovalDesk } from '@/lib/approvals/supabaseApprovalStores'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }
const NOTE = 'An approval covers exactly the action and detail shown here, and nothing else. Compare them with what you are about to do. Anything different needs its own request.'

async function caller(request: Request, scope: 'agent:read' | 'agent:write') {
  const db = createAdminClient()
  const auth = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!auth) return { error: NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 }) }
  if (!requireScope(auth.scopes, scope)) return { error: NextResponse.json({ error: `Insufficient scopes: ${scope} required` }, { status: 403 }) }
  return { db, auth }
}

const unavailable = () => NextResponse.json({ error: 'Could not reach approvals. Try again shortly.', code: 'APPROVALS_UNAVAILABLE' }, { status: 503 })

/**
 * DEV-032 (MCP request_approval): an agent asks the owner before a step that
 * needs their yes. The owner is notified on their phone; poll get_approval.
 * This route can only ask. Nothing an agent holds can answer.
 */
export async function POST(request: Request) {
  const ctx = await caller(request, 'agent:write')
  if (ctx.error) return ctx.error
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 })
  try {
    const device = await createDeviceRegistry(ctx.db as any).deviceForKey(ctx.auth.userId, ctx.auth.keyId)
    const result = await createApprovalDesk(ctx.db as any).request(
      { userId: ctx.auth.userId, device, conversationLabel: request.headers.get('x-scholarcal-conversation') },
      { action: body.action, detail: body.detail, requestId: body.request_id, expiresInSeconds: body.expires_in_seconds },
      new Date(),
    )
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
    return NextResponse.json({ approval: result.value.approval, note: NOTE }, { status: result.value.created ? 201 : 200, headers: noStore })
  } catch { return unavailable() }
}

/** DEV-035 (MCP get_approval): the owner's answer to one request, with the exact text it covers. */
export async function GET(request: Request) {
  const ctx = await caller(request, 'agent:read')
  if (ctx.error) return ctx.error
  const id = new URL(request.url).searchParams.get('id') ?? ''
  try {
    const result = await createApprovalDesk(ctx.db as any, { notify: false }).get(ctx.auth.userId, id, new Date())
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
    return NextResponse.json({ approval: result.value, note: NOTE }, { headers: noStore })
  } catch { return unavailable() }
}

/**
 * DEV-040: the machine that asked takes back its own unanswered request when
 * nothing will run for it any more. It can only retire the request; it can
 * never answer it.
 */
export async function DELETE(request: Request) {
  const ctx = await caller(request, 'agent:write')
  if (ctx.error) return ctx.error
  const id = new URL(request.url).searchParams.get('id') ?? ''
  try {
    const device = await createDeviceRegistry(ctx.db as any).deviceForKey(ctx.auth.userId, ctx.auth.keyId)
    const result = await createApprovalDesk(ctx.db as any, { notify: false }).withdraw({ userId: ctx.auth.userId, device }, id, new Date())
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
    return NextResponse.json({ approval: result.value }, { headers: noStore })
  } catch { return unavailable() }
}
