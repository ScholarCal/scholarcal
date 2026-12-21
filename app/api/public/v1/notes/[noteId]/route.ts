import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { patchNoteResponse } from '@/lib/notes/writeRequest'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { getCanonicalNote, noteForApi, NotesServiceError } from '@/lib/notes/service'

export const dynamic = 'force-dynamic'

const noteIdSchema = z.string().uuid()

// Agent-facing read of a single note, including its body. Read mirror of
// GET /api/notes/[noteId], authenticated by API key + agent:read.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ noteId: string }> },
) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const parsedId = noteIdSchema.safeParse((await params).noteId)
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid note id' }, { status: 400 })
  }

  try {
    const note = await getCanonicalNote({
      db: supabase as any,
      userId: auth.userId,
      noteId: parsedId.data,
    })
    return NextResponse.json({ success: true, note: noteForApi(note) })
  } catch (error) {
    if (error instanceof NotesServiceError) {
      const status = error.code === 'NOTE_NOT_FOUND' ? 404 : 500
      return NextResponse.json({ error: error.message, code: error.code }, { status })
    }
    return NextResponse.json({ error: 'Could not load note' }, { status: 500 })
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const id = noteIdSchema.safeParse((await params).noteId)
  if (!id.success) return NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 })
  const { db, userId, keyId } = auth.principal
  return patchNoteResponse(request, { db, userId, noteId: id.data, actor: { keyId } })
}
