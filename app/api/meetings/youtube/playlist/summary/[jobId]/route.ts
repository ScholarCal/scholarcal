import { NextResponse } from 'next/server'

import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'YOUTUBE_PLAYLIST_UNAUTHORIZED' }, { status: 401 })
  const { supabase, user } = auth

  const db = supabase as any
  const { data: job, error: jobError } = await db
    .from('youtube_summary_jobs')
    .select('id,status,total_items,processed_items,succeeded_items,failed_items,last_error,created_at')
    .eq('id', jobId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (jobError) return NextResponse.json({ error: jobError.message, code: 'YOUTUBE_PLAYLIST_JOB_FETCH_FAILED' }, { status: 500 })
  if (!job) return NextResponse.json({ error: 'Job not found', code: 'YOUTUBE_PLAYLIST_JOB_NOT_FOUND' }, { status: 404 })

  const { data: items, error: itemsError } = await db
    .from('youtube_summary_job_items')
    .select('video_id,title,status,meeting_id,error')
    .eq('job_id', jobId)
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })

  if (itemsError) return NextResponse.json({ error: itemsError.message, code: 'YOUTUBE_PLAYLIST_ITEMS_FETCH_FAILED' }, { status: 500 })

  return NextResponse.json({ success: true, job, items: items ?? [] })
}
