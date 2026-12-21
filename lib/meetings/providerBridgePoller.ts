type PollResult = { scanned: number; updated: number }

function updatesForEvent(event: string): Record<string, string> | null {
  if (event === 'transcript.ready') return { transcript_status: 'ready' }
  if (event === 'summary.ready') return { summary_status: 'ready' }
  if (event === 'recommendations.ready') return { recommendations_status: 'ready' }
  if (event === 'meeting.failed') {
    return {
      status: 'failed',
      transcript_status: 'failed',
      summary_status: 'failed',
      recommendations_status: 'failed',
    }
  }
  return null
}

export async function pollMeetingsProviderBridge({ db, limit = 25 }: { db: any; limit?: number }): Promise<PollResult> {
  const { data: rows, error } = await db
    .from('meeting_sessions')
    .select('id,user_id,metadata')
    .in('status', ['recording', 'processing'])
    .order('updated_at', { ascending: false })
    .limit(limit)

  if (error || !rows) return { scanned: 0, updated: 0 }

  let updated = 0

  for (const meeting of rows as Array<{ id: string; user_id: string; metadata?: { external_session_id?: string } }>) {
    const externalSessionId = String(meeting.metadata?.external_session_id ?? meeting.id)

    const { data: providerStatus } = await db
      .from('meeting_provider_bridge_status')
      .select('event')
      .eq('external_session_id', externalSessionId)
      .eq('user_id', meeting.user_id)
      .maybeSingle()

    const updates = updatesForEvent(String(providerStatus?.event ?? ''))
    if (!updates) continue

    await db.from('meeting_sessions').update(updates).eq('id', meeting.id).eq('user_id', meeting.user_id)
    updated += 1
  }

  return { scanned: rows.length, updated }
}
