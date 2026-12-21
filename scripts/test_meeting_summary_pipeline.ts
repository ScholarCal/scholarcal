import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'

import { processMeetingSummary } from '../lib/meetings/summary'

dotenv.config({ path: '.env.local' })
dotenv.config({ path: '.env' })

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('Missing supabase env')

const sb = createClient(url, key)

async function main() {
  const { data: latestMeeting } = await sb
    .from('meeting_sessions')
    .select('user_id')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!latestMeeting?.user_id) throw new Error('No user_id found')
  const userId = latestMeeting.user_id

  const { data: meeting, error: meetingErr } = await sb
    .from('meeting_sessions')
    .insert({
      user_id: userId,
      title: `TEST Pipeline Summary ${new Date().toISOString()}`,
      source: 'api',
      status: 'completed',
      transcript_status: 'ready',
      summary_status: 'processing',
      recommendations_status: 'pending',
      metadata: { test_mode: true, source: 'script' },
    })
    .select('id')
    .single()

  if (meetingErr || !meeting?.id) throw new Error(meetingErr?.message || 'meeting create failed')

  const transcript = [
    'Decision: Ship playlist bulk summaries this week.',
    'Risk: YouTube captions may be unavailable on some videos.',
    'Action: Add fallback transcription worker for no-caption videos.',
    'We will monitor processing jobs and alert users when complete.',
  ]

  const { error: segErr } = await sb.from('meeting_transcript_segments').upsert(
    transcript.map((text, i) => ({
      meeting_id: meeting.id,
      user_id: userId,
      segment_index: i,
      text,
      confidence: 0.9,
      language_code: 'en',
    })),
    { onConflict: 'meeting_id,segment_index' },
  )
  if (segErr) throw new Error(segErr.message)

  await processMeetingSummary({ db: sb as any, meetingId: meeting.id, userId, style: 'briefing' })

  const { data: summary, error: sumErr } = await sb
    .from('meeting_summaries')
    .select('headline,summary_markdown,decisions,risks')
    .eq('meeting_id', meeting.id)
    .maybeSingle()

  if (sumErr || !summary) throw new Error(sumErr?.message || 'summary missing')

  console.log(JSON.stringify({
    ok: true,
    meetingId: meeting.id,
    headline: summary.headline,
    summaryPreview: String(summary.summary_markdown || '').slice(0, 240),
    decisions: summary.decisions,
    risks: summary.risks,
  }, null, 2))
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e?.message || String(e) }, null, 2))
  process.exit(1)
})
