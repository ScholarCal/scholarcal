import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { isYouTubeWorkerAuthorized } from '@/lib/meetings/youtubeWorkerAuth'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!isYouTubeWorkerAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = createAdminClient() as any
  const { data, error } = await db.rpc('claim_youtube_summary_item', {
    p_lease_token: randomUUID(),
    p_lease_seconds: 3600,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const item = Array.isArray(data) ? data[0] ?? null : data ?? null
  return NextResponse.json({ item })
}
