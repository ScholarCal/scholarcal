import { createClient } from '@supabase/supabase-js'
import dotenv from 'dotenv'

import { fetchYouTubeTranscript } from '../lib/meetings/youtube'
import { createMeetingFromTranscript } from '../lib/meetings/youtubeSummary'

dotenv.config({ path: '.env.local' })
dotenv.config({ path: '.env' })

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('Missing supabase env')

const sb = createClient(url, key)

async function main() {
  const testVideo = process.argv[2] || 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
  const yt = await fetchYouTubeTranscript(testVideo)

  const { data: latestMeeting, error: latestErr } = await sb
    .from('meeting_sessions')
    .select('user_id')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (latestErr || !latestMeeting?.user_id) throw new Error(`No user_id found: ${latestErr?.message || 'none'}`)

  const out = await createMeetingFromTranscript({
    db: sb as any,
    userId: latestMeeting.user_id,
    title: `TEST YouTube summary ${new Date().toISOString()}`,
    sourceMeta: { youtube_url: testVideo, youtube_video_id: yt.videoId, test_mode: true },
    transcript: yt.transcript,
  })

  const { data: summary } = await sb
    .from('meeting_summaries')
    .select('headline, summary_markdown')
    .eq('meeting_id', out.meetingId)
    .maybeSingle()

  console.log(JSON.stringify({
    ok: true,
    videoId: yt.videoId,
    transcriptChars: yt.transcript.length,
    meetingId: out.meetingId,
    segmentCount: out.segmentCount,
    headline: summary?.headline || null,
    summaryPreview: String(summary?.summary_markdown || '').slice(0, 280),
  }, null, 2))
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e?.message || String(e) }, null, 2))
  process.exit(1)
})
