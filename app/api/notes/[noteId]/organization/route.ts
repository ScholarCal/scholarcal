import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { setNoteOrganization } from '@/lib/notes/sharing'
import { sharingErrorResponse } from '@/lib/notes/sharingHttp'
import { parseNoteId } from '@/lib/notes/sharesRequest'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ organization_id: z.string().uuid().nullable() }).strict()

// ORG-007: the share dialog's organization tag. Author only, accepted members
// only; does not bump the note version, so an open editor keeps autosaving.
export async function PUT(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })
  const noteId = parseNoteId((await params).noteId)
  if (!noteId) return NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 })
  const body = bodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'organization_id must be an id or null', code: 'NOTE_VALIDATION_FAILED' }, { status: 400 })
  try {
    const note = await setNoteOrganization(createAdminClient(), auth.user.id, noteId, body.data.organization_id)
    return NextResponse.json({ success: true, note })
  } catch (error) {
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    return NextResponse.json({ error: 'Could not tag the note', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}
