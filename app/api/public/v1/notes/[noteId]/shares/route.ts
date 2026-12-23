import { NextResponse } from 'next/server'
import { authenticateAgentKey, type AgentScope } from '@/lib/publicApi/agentAuth'
import { listSharesResponse, parseNoteId, revokeShareResponse, shareNoteResponse } from '@/lib/notes/sharesRequest'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ noteId: string }> }

// ORG-007/ORG-010: agent mirror of /api/notes/{noteId}/shares. The key's owner
// must be the note's author (checked in lib/notes/sharing.ts: the
// service-role client bypasses RLS). Sharing never emails anyone.
async function context(request: Request, params: Params['params'], scope: AgentScope) {
  const auth = await authenticateAgentKey(request, scope)
  if (!auth.ok) return { ok: false, response: auth.response } as const
  const noteId = parseNoteId((await params).noteId)
  if (!noteId) return { ok: false, response: NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 }) } as const
  return { ok: true, db: auth.principal.db, userId: auth.principal.userId, noteId } as const
}

export async function GET(request: Request, { params }: Params) {
  const ctx = await context(request, params, 'agent:read')
  if (!ctx.ok) return ctx.response
  return listSharesResponse(ctx.db, ctx.userId, ctx.noteId)
}

export async function POST(request: Request, { params }: Params) {
  const ctx = await context(request, params, 'agent:write')
  if (!ctx.ok) return ctx.response
  return shareNoteResponse(request, ctx.db, ctx.userId, ctx.noteId)
}

export async function DELETE(request: Request, { params }: Params) {
  const ctx = await context(request, params, 'agent:write')
  if (!ctx.ok) return ctx.response
  return revokeShareResponse(request, ctx.db, ctx.userId, ctx.noteId)
}
