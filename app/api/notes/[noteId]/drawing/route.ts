import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  DrawingValidationError,
  EMPTY_SCENE,
  sanitizeScene,
  type DrawingScene,
} from '@/lib/notes/drawing'

export const dynamic = 'force-dynamic'

type DrawingRow = {
  id: string
  scene: DrawingScene
  source_pdf_url: string | null
  source_pdf_name: string | null
  page_count: number
  version: number
  updated_at: string
}

const SELECT = 'id,scene,source_pdf_url,source_pdf_name,page_count,version,updated_at'

/**
 * What a save returns. The client already holds the scene it just sent and only
 * needs the new version for its next write; echoing the scene back doubled the
 * transfer of every save (PERF-010).
 */
const SAVE_ACK = 'version,updated_at'

function saveAck(row: { version: number; updated_at: string | null }) {
  return NextResponse.json({ success: true, drawing: { version: row.version, updated_at: row.updated_at } })
}

/**
 * Confirm the note is the caller's before touching its drawing.
 *
 * RLS and the composite foreign key both enforce this, but doing it here turns
 * "row not found" into a 404 the client can act on rather than a policy
 * violation surfacing as a 500.
 */
async function ownsNote(db: any, userId: string, noteId: string): Promise<boolean> {
  const { data } = await db
    .from('notes')
    .select('id')
    .eq('id', noteId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle()
  return Boolean(data)
}

export async function GET(request: Request, context: { params: Promise<{ noteId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })

  const { noteId } = await context.params
  const db = auth.supabase as any

  if (!(await ownsNote(db, auth.user.id, noteId))) {
    return NextResponse.json({ error: 'Note not found', code: 'NOTE_NOT_FOUND' }, { status: 404 })
  }

  const { data, error } = await db
    .from('note_drawings')
    .select(SELECT)
    .eq('note_id', noteId)
    .eq('user_id', auth.user.id)
    .maybeSingle()

  if (error) {
    console.error('[notes.drawing.load]', { noteId, error: error.message })
    return NextResponse.json({ error: 'Could not load the drawing', code: 'DRAWING_LOAD_FAILED' }, { status: 500 })
  }

  // A note with no drawing yet is not an error — it is an empty canvas. Nothing
  // is written until the user actually draws something.
  return NextResponse.json({
    success: true,
    drawing: (data as DrawingRow | null) ?? {
      id: null,
      scene: EMPTY_SCENE,
      source_pdf_url: null,
      source_pdf_name: null,
      page_count: 0,
      version: 0,
      updated_at: null,
    },
  })
}

export async function PUT(request: Request, context: { params: Promise<{ noteId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })

  const { noteId } = await context.params
  const db = auth.supabase as any

  let body: {
    scene?: unknown
    expected_version?: unknown
    source_pdf_url?: unknown
    source_pdf_name?: unknown
    page_count?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body', code: 'DRAWING_INVALID' }, { status: 400 })
  }

  let scene: DrawingScene
  try {
    scene = sanitizeScene(body.scene)
  } catch (error) {
    if (error instanceof DrawingValidationError) {
      return NextResponse.json({ error: error.message, code: 'DRAWING_INVALID' }, { status: 400 })
    }
    throw error
  }

  if (!(await ownsNote(db, auth.user.id, noteId))) {
    return NextResponse.json({ error: 'Note not found', code: 'NOTE_NOT_FOUND' }, { status: 404 })
  }

  const expectedVersion = Number(body.expected_version ?? 0)
  const patch = {
    scene,
    ...(body.source_pdf_url === undefined ? {} : { source_pdf_url: body.source_pdf_url as string | null }),
    ...(body.source_pdf_name === undefined ? {} : { source_pdf_name: body.source_pdf_name as string | null }),
    ...(body.page_count === undefined ? {} : { page_count: Number(body.page_count) || 0 }),
  }

  // version 0 means "the client has never seen a stored drawing", so this is
  // the first save for this note.
  if (expectedVersion === 0) {
    const { data, error } = await db
      .from('note_drawings')
      .insert({ note_id: noteId, user_id: auth.user.id, version: 1, ...patch })
      .select(SAVE_ACK)
      .maybeSingle()

    if (!error && data) return saveAck(data)

    // A drawing already exists — another tab created it between the client's
    // load and this save. Report the conflict rather than clobbering it.
    if (String(error?.code) === '23505') {
      return NextResponse.json(
        { error: 'This drawing was created somewhere else', code: 'DRAWING_VERSION_CONFLICT' },
        { status: 409 },
      )
    }
    console.error('[notes.drawing.create]', { noteId, error: error?.message })
    return NextResponse.json({ error: 'Could not save the drawing', code: 'DRAWING_SAVE_FAILED' }, { status: 500 })
  }

  const { data, error } = await db
    .from('note_drawings')
    .update({ ...patch, version: expectedVersion + 1 })
    .eq('note_id', noteId)
    .eq('user_id', auth.user.id)
    .eq('version', expectedVersion)
    .select(SAVE_ACK)
    .maybeSingle()

  if (error) {
    console.error('[notes.drawing.save]', { noteId, error: error.message })
    return NextResponse.json({ error: 'Could not save the drawing', code: 'DRAWING_SAVE_FAILED' }, { status: 500 })
  }
  if (!data) {
    // The version guard matched nothing: another tab saved first. Losing a
    // drawing silently is worse than making the user reload.
    return NextResponse.json(
      { error: 'This drawing was updated somewhere else', code: 'DRAWING_VERSION_CONFLICT' },
      { status: 409 },
    )
  }

  return saveAck(data)
}
