import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { listSharesResponse, parseNoteId, revokeShareResponse, shareNoteResponse } from '@/lib/notes/sharesRequest'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ noteId: string }> }

// ORG-007: the author lists, adds (one or many people at once) and removes
// shares. Session only; agents use /api/public/v1/notes/{noteId}/shares.
async function context(request: Request, params: Params['params']) {
  const auth = await authenticateRequest(request)
  if (!auth) return { ok: false, response: NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 }) } as const
  const noteId = parseNoteId((await params).noteId)
  if (!noteId) return { ok: false, response: NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 }) } as const
  return { ok: true, userId: auth.user.id, noteId, db: createAdminClient() } as const
}

export async function GET(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (!ctx.ok) return ctx.response
  return listSharesResponse(ctx.db, ctx.userId, ctx.noteId)
}

export async function POST(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (!ctx.ok) return ctx.response
  return shareNoteResponse(request, ctx.db, ctx.userId, ctx.noteId)
}

export async function DELETE(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (!ctx.ok) return ctx.response
  return revokeShareResponse(request, ctx.db, ctx.userId, ctx.noteId)
}
