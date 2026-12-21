import { NextResponse } from 'next/server'
import path from 'node:path'
import { list } from '@vercel/blob'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  const rawId = decodeURIComponent(id ?? '')
  if (!rawId || rawId.includes('/') || rawId.includes('..')) {
    return NextResponse.json({ error: 'Invalid file id' }, { status: 400 })
  }

  // Uploads live in Vercel Blob under a per-user prefix; the auth check above
  // gates access, then the client is redirected to the unguessable blob URL.
  try {
    const { blobs } = await list({ prefix: `schedule-uploads/${user.id}/` })
    const match = blobs.find((blob) => path.posix.basename(blob.pathname) === rawId)
    if (!match) {
      return NextResponse.json({ error: 'File not found' }, { status: 404 })
    }
    return NextResponse.redirect(match.url, 307)
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 })
  }
}
