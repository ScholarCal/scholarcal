import { NextResponse } from 'next/server'
import { z } from 'zod'
import { listNoteShares, revokeNoteShare, shareNote, shareNoteBodySchema } from './sharing'
import { sharingErrorResponse } from './sharingHttp'

/**
 * ORG-007 share endpoints, shared by the session route
 * (/api/notes/{id}/shares) and the agent route (/api/public/v1/notes/{id}/shares).
 * `db` must be the service-role client: note_shares has no write policy, and
 * every function below checks that the caller is the note's author.
 */

const idSchema = z.string().uuid()

function failure(error: unknown, label: string) {
  const sharing = sharingErrorResponse(error)
  if (sharing) return sharing
  console.error(`[notes.shares.${label}.error]`, { error: error instanceof Error ? error.message : String(error) })
  return NextResponse.json({ error: 'Could not update sharing', code: 'NOTE_SHARE_STORAGE_FAILED' }, { status: 500 })
}

export function parseNoteId(raw: string): string | null {
  const parsed = idSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export async function listSharesResponse(db: unknown, userId: string, noteId: string) {
  try {
    return NextResponse.json({ success: true, shares: await listNoteShares(db, userId, noteId) })
  } catch (error) {
    return failure(error, 'list')
  }
}

export async function shareNoteResponse(request: Request, db: unknown, userId: string, noteId: string) {
  const parsed = shareNoteBodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTE_SHARE_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }
  try {
    const { results } = await shareNote(db, userId, noteId, parsed.data)
    return NextResponse.json({
      success: true,
      results,
      shared: results.filter((result) => result.status === 'shared').length,
    })
  } catch (error) {
    return failure(error, 'create')
  }
}

export async function revokeShareResponse(request: Request, db: unknown, userId: string, noteId: string) {
  const url = new URL(request.url)
  const body = await request.json().catch(() => null) as { shared_with_user_id?: unknown } | null
  const target = idSchema.safeParse(url.searchParams.get('shared_with_user_id') ?? body?.shared_with_user_id)
  if (!target.success) {
    return NextResponse.json({ error: 'shared_with_user_id must be a user id', code: 'NOTE_SHARE_INVALID' }, { status: 400 })
  }
  try {
    return NextResponse.json({ success: true, ...(await revokeNoteShare(db, userId, noteId, target.data)) })
  } catch (error) {
    return failure(error, 'revoke')
  }
}
