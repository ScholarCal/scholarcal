import { NextResponse } from 'next/server'
import path from 'node:path'
import { put } from '@vercel/blob'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Binary assets for a note's drawing: rendered PDF pages, and pasted images.
 *
 * They go to Vercel Blob rather than into the scene, because Excalidraw inlines
 * images as base64 and a scene carrying a few of those is tens of megabytes of
 * JSONB that has to be parsed every time the note opens. The scene keeps only a
 * URL.
 *
 * Mirrors app/api/schedules/upload/route.ts, which is the established shape
 * here: a per-user prefix, an extension allowlist, and a size cap.
 */

const MAX_ASSET_BYTES = 8 * 1024 * 1024
const MAX_ASSETS_PER_REQUEST = 40
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.pdf']

function assetPrefix(userId: string, noteId: string): string {
  return `note-drawings/${userId}/${noteId}/`
}

function sanitizeFilename(name: string): string {
  const extension = path.extname(name).toLowerCase()
  const base = path.basename(name, extension).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60)
  const safeExtension = ALLOWED_EXTENSIONS.includes(extension) ? extension : '.png'
  return `${base || 'asset'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExtension}`
}

export async function POST(request: Request, context: { params: Promise<{ noteId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })

  const { noteId } = await context.params
  const db = auth.supabase as any

  // Uploading against someone else's note would put their id in our storage
  // path, so ownership is checked before anything is written.
  const { data: note } = await db
    .from('notes')
    .select('id')
    .eq('id', noteId)
    .eq('user_id', auth.user.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (!note) return NextResponse.json({ error: 'Note not found', code: 'NOTE_NOT_FOUND' }, { status: 404 })

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Expected a multipart upload', code: 'ASSET_INVALID' }, { status: 400 })
  }

  const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File)
  if (files.length === 0) {
    return NextResponse.json({ error: 'No files were uploaded', code: 'ASSET_INVALID' }, { status: 400 })
  }
  if (files.length > MAX_ASSETS_PER_REQUEST) {
    return NextResponse.json(
      { error: `At most ${MAX_ASSETS_PER_REQUEST} files per upload`, code: 'ASSET_TOO_MANY' },
      { status: 400 },
    )
  }

  const prefix = assetPrefix(auth.user.id, noteId)
  const saved: Array<{ name: string; url: string; contentType: string }> = []

  for (const file of files) {
    if (file.size === 0) continue
    if (file.size > MAX_ASSET_BYTES) {
      return NextResponse.json(
        { error: `"${file.name}" is larger than ${MAX_ASSET_BYTES / 1024 / 1024} MB`, code: 'ASSET_TOO_LARGE' },
        { status: 400 },
      )
    }

    const extension = path.extname(file.name).toLowerCase()
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      return NextResponse.json(
        { error: `"${file.name}" is not a supported file type`, code: 'ASSET_UNSUPPORTED' },
        { status: 400 },
      )
    }

    const filename = sanitizeFilename(file.name)
    const contentType = file.type || 'application/octet-stream'
    try {
      const blob = await put(`${prefix}${filename}`, await file.arrayBuffer(), {
        access: 'public',
        contentType,
        addRandomSuffix: false,
      })
      saved.push({ name: filename, url: blob.url, contentType })
    } catch (error) {
      console.error('[notes.drawing.asset]', {
        noteId,
        error: error instanceof Error ? error.message : String(error),
      })
      return NextResponse.json({ error: 'Could not store the file', code: 'ASSET_STORE_FAILED' }, { status: 502 })
    }
  }

  return NextResponse.json({ success: true, assets: saved })
}
