export function isCanvasHelpRequest(message: string): boolean {
  if (!/\bcanvas\b/i.test(message)) return false
  return /\bhow\b.*\b(connect|link|integrate)\b/i.test(message)
    || (/\b(assignments?|events?|deadlines?)\b/i.test(message)
      && /\b(why|missing|aren['’]?t|isn['’]?t|not (showing|syncing|imported))\b/i.test(message))
}

export async function answerCanvasHelp(db: any, userId: string, message: string): Promise<string> {
  const helpLink = ' Full troubleshooting: https://scholarcal.com/help#canvas'
  const connectSteps = 'In your school’s Canvas, open Calendar → Calendar Feed and copy the feed link. In ScholarCal, open Settings → Integrations → Canvas iCal Feed and paste it there. You do not enter your school password into ScholarCal.' + helpLink
  if (/\bhow\b.*\b(connect|link|integrate)\b/i.test(message)) return connectSteps

  const [{ data: subscriptions, error: feedError }, { data: integration, error: connectionError }] = await Promise.all([
    db.from('calendar_subscriptions').select('id,name,provider_hint,enabled,last_synced_at,last_error').eq('user_id', userId),
    db.from('calendar_integrations').select('status,last_sync_at').eq('user_id', userId).eq('provider', 'canvas').maybeSingle(),
  ])
  if (feedError || connectionError) return 'I could not check your Canvas connection right now. Open Settings → Integrations to check its sync status. An assignment must be published in the connected calendar feed to import through that feed.' + helpLink
  const canvasFeeds = (subscriptions ?? []).filter((feed: any) => feed.provider_hint === 'canvas' || /canvas/i.test(feed.name ?? ''))
  const activeFeeds = canvasFeeds.filter((feed: any) => feed.enabled)
  if (activeFeeds.length > 0) {
    if (activeFeeds.some((feed: any) => feed.last_error)) {
      return 'Your Canvas calendar feed is connected, but its latest sync failed. Open Settings → Integrations → Canvas iCal Feed to retry or replace the feed link. Your existing imported events are still saved.' + helpLink
    }
    const { count, error } = await db.from('calendar_subscription_events').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).in('subscription_id', activeFeeds.map((feed: any) => feed.id)).eq('is_stale', false)
    const countText = !error && typeof count === 'number' ? ` ScholarCal currently has ${count} entries from that feed.` : ''
    return `Your Canvas calendar feed is connected.${countText} This feed only supplies the events and due dates Canvas publishes in it; it does not give ScholarCal access to every course assignment. Check whether the missing assignment appears in your Canvas calendar and has a due date. You can also upload the course syllabus or assignment checklist here to import its deadlines.` + helpLink
  }
  if (integration?.status === 'active') return 'Your Canvas API connection is active. Check Settings → Integrations for its last sync and retry syncing. To trace a missing assignment, tell me its course and title; an active connection alone does not establish that every assignment was imported.' + helpLink
  if (canvasFeeds.length > 0) return 'Your Canvas calendar feed is paused. Enable it in Settings → Integrations → Canvas iCal Feed to resume importing updates.' + helpLink
  return `I could not find an active Canvas connection on your account. ${connectSteps}`
}
