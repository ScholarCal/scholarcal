import { NextResponse } from 'next/server'
import { createNoteResponse } from '@/lib/notes/writeRequest'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { listNotesQuerySchema } from '@/lib/notes/schema'
import { createAdminClient } from '@/lib/supabase/admin'
import { listOrganizationNotes, listSharedWithMe } from '@/lib/notes/sharing'
import { sharingErrorResponse } from '@/lib/notes/sharingHttp'
import {
  NotesServiceError,
  listCanonicalNotes,
  noteForApi,
} from '@/lib/notes/service'
import {
  weeklyUsageLimitFromError,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'

export const dynamic = 'force-dynamic'

function serviceErrorResponse(error: unknown) {
  if (!(error instanceof NotesServiceError)) return null
  const status = error.code === 'NOTE_NOT_FOUND'
    ? 404
    : error.code === 'NOTE_VERSION_CONFLICT' || error.code === 'NOTE_DUPLICATE_SOURCE' || error.code === 'NOTE_MUTATION_REUSED'
      ? 409
      : error.code === 'NOTE_PARENT_INVALID'
        ? 400
        : 500
  return NextResponse.json({ error: error.message, code: error.code }, { status })
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })

  const url = new URL(request.url)
  const parsed = listNotesQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTES_QUERY_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    // ORG-007: "Shared with me" and the organization filter read other
    // people's notes, so they run on the service role with explicit checks.
    if (parsed.data.view === 'shared' || parsed.data.organization_id) {
      const admin = createAdminClient() as any
      const result = parsed.data.view === 'shared'
        ? await listSharedWithMe(admin, auth.user.id, parsed.data)
        : await listOrganizationNotes(admin, auth.user.id, parsed.data.organization_id!, parsed.data)
      return NextResponse.json({ success: true, ...result, notes: result.notes.map(noteForApi) })
    }
    const result = await listCanonicalNotes({ db: auth.supabase as any, userId: auth.user.id, query: parsed.data })
    return NextResponse.json({ success: true, ...result, notes: result.notes.map(noteForApi) })
  } catch (error) {
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    const usageLimit = weeklyUsageLimitFromError(error)
    if (usageLimit) {
      return NextResponse.json(weeklyUsageLimitPayload(usageLimit), { status: 429 })
    }
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.list.error]', { error: error instanceof Error ? error.message : String(error), userId: auth.user.id })
    return NextResponse.json({ error: 'Could not load notes', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })
  return createNoteResponse(request, {
    db: auth.supabase, userId: auth.user.id,
    actor: auth.authMode === 'api_key' ? { keyId: auth.keyId } : undefined,
  })
}
