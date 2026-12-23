import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { createNoteResponse } from '@/lib/notes/writeRequest'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { listNotesQuerySchema } from '@/lib/notes/schema'
import { listCanonicalNotes, noteForApi, NotesServiceError } from '@/lib/notes/service'
import { listOrganizationNotes, listSharedWithMe } from '@/lib/notes/sharing'
import { sharingErrorResponse } from '@/lib/notes/sharingHttp'

export const dynamic = 'force-dynamic'

// Agent-facing list of the owner's notes (and, since meetings write their
// summary into the note they own, the index of recordings). Read mirror of
// GET /api/notes, authenticated by API key + agent:read instead of a session.
export async function GET(request: Request) {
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

  const url = new URL(request.url)
  const parsed = listNotesQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  try {
    // ORG-007: ?view=shared and ?organization_id= read other people's notes;
    // the service-role client bypasses RLS, so sharing.ts checks access itself.
    const result = parsed.data.view === 'shared'
      ? await listSharedWithMe(supabase as any, auth.userId, parsed.data)
      : parsed.data.organization_id
        ? await listOrganizationNotes(supabase as any, auth.userId, parsed.data.organization_id, parsed.data)
        : await listCanonicalNotes({
          db: supabase as any,
          userId: auth.userId,
          query: parsed.data,
        })
    return NextResponse.json({
      success: true,
      notes: result.notes.map(noteForApi),
      count: result.count,
      page: result.page,
      limit: result.limit,
    })
  } catch (error) {
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    if (error instanceof NotesServiceError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 500 })
    }
    return NextResponse.json({ error: 'Could not load notes' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId, keyId } = auth.principal
  return createNoteResponse(request, { db, userId, actor: { keyId } })
}
