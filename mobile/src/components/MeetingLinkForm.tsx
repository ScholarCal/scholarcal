import { useEffect, useRef, useState } from 'react'
import { youTubeSummaryAccess } from '../../../lib/videos/youtubeAccess'
import { detectYouTubeLink, summarizeButtonLabel } from '../../../lib/videos/youtubeLink'
import { describeYouTubeFailure, isTerminalJobStatus, type VideoSummaryJob } from '../../../lib/videos/summaryJob'
import { parseUsageLimitPayload, type UsageLimitPayload } from '../../../lib/billing/usageLimit'
import { ApiError, apiJson, postJson } from '../lib/api'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import { PlanLimitNotice } from './PlanLimitNotice'

function isMeetingLink(input: string) {
  try {
    const url = new URL(input)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /^(?:meet\.google\.com|teams\.(?:microsoft|live)\.com|(?:[\w-]+\.)*zoom\.us)$/.test(url.hostname) &&
      url.pathname.length > 1
  } catch { return false }
}

export function MeetingLinkForm({ userId, online, onRefresh, onOpen, onViewPlans }: {
  userId: string
  online: boolean
  onRefresh: () => Promise<void>
  onOpen: (id: string) => void
  onViewPlans: () => void
}) {
  const key = scopedCacheKey(userId, 'youtube-job')
  const [jobId, setJobId] = useState(() => readCache<string[]>(key)?.data[0] ?? '')
  const [input, setInput] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [upgrade, setUpgrade] = useState(false)
  const [limit, setLimit] = useState<UsageLimitPayload | null>(null)
  const [tier, setTier] = useState<string>()
  const [videoEnabled, setVideoEnabled] = useState<boolean>()
  const attempt = useRef('')
  const video = detectYouTubeLink(input)
  const requiresPlan = Boolean(video && videoEnabled !== false && youTubeSummaryAccess(tier) === 'upgrade')
  const bot = !video && isMeetingLink(input.trim())

  useEffect(() => {
    let active = true
    apiJson<{ tier?: string; features?: { videoSummaries?: boolean } }>('/api/billing/entitlements')
      .then(data => { if (active) { setVideoEnabled(data.features?.videoSummaries); setTier(data.tier) } }).catch(() => {})
    return () => { active = false }
  }, [online])

  useEffect(() => {
    if (!jobId || !online) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { job } = await apiJson<{ job: VideoSummaryJob }>(`/api/meetings/youtube/playlist/summary/${jobId}`)
        if (!active) return
        setMessage(isTerminalJobStatus(job.status)
          ? (job.last_error || `Summary job ${job.status}. ${job.succeeded_items} of ${job.total_items} videos saved.`)
          : `Preparing summaries · ${job.processed_items} of ${job.total_items} processed`)
        if (isTerminalJobStatus(job.status)) {
          writeCache(key, [])
          setJobId('')
          void onRefresh()
          return
        }
      } catch (cause) {
        if (!active) return
        if (cause instanceof ApiError && cause.status === 404) {
          setMessage('This summary job is no longer available.')
          writeCache(key, [])
          setJobId('')
          return
        }
        setMessage('Waiting for the latest summary progress…')
      }
      timer = setTimeout(poll, 4000)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [jobId, online, key, onRefresh])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !online || requiresPlan || (video ? videoEnabled === false || jobId : !bot || !consent)) return
    setBusy(true)
    setMessage('')
    setUpgrade(false)
    setLimit(null)
    try {
      if (video) {
        type Result = { job_id?: string; meeting_id?: string }
        const result = video.kind === 'video'
          ? await postJson<Result>('/api/meetings/youtube/summary', {
            url: video.url, intent: 'summarize_youtube', action_id: crypto.randomUUID(),
          })
          : await postJson<Result>('/api/meetings/youtube/playlist/summary', { playlist_url: video.url, max_items: 8 })
        if (result.job_id) {
          writeCache(key, [result.job_id])
          setJobId(result.job_id)
          setMessage('Summary queued.')
        } else if (result.meeting_id) {
          void onRefresh()
          onOpen(result.meeting_id)
        } else throw new Error('The summary service returned no result.')
      } else {
        attempt.current ||= crypto.randomUUID()
        const result = await apiJson<{ data: { meeting_id: string } }>('/api/meetings/start', {
          method: 'POST', headers: { 'Idempotency-Key': attempt.current },
          body: JSON.stringify({
            title: 'Meeting on ' + new URL(input).hostname, source: 'manual', meeting_url: input.trim(),
            require_provider: true, capture: { audio: true, screen: false, system_audio: false },
            consent: { user_confirmed_recording: true, disclaimer_version: 'mobile-bot-v1' },
          }),
        })
        attempt.current = ''
        setMessage('Meeting bot requested. Open the meeting to stop recording.')
        void onRefresh()
        onOpen(result.data.meeting_id)
      }
      setInput('')
      setConsent(false)
    } catch (cause) {
      const payload = cause instanceof ApiError ? cause.payload as { code?: string; decision?: string } | null : null
      const quota = parseUsageLimitPayload(payload)
      if (quota) setLimit(quota)
      else if (payload?.decision === 'upgrade_required') {
        setUpgrade(true)
        setMessage('YouTube summaries require an eligible plan.')
      } else if (payload?.decision === 'quota_exceeded') setMessage('You have reached your video summary limit for this period.')
      else setMessage(describeYouTubeFailure(payload?.code, cause instanceof Error ? cause.message : 'Unable to process the link.'))
    } finally { setBusy(false) }
  }

  return <form className="meeting-link-form" onSubmit={submit}>
    <label htmlFor="meeting-link">Add a meeting or YouTube link</label>
    <input id="meeting-link" value={input} inputMode="url" autoCapitalize="none" autoCorrect="off" disabled={busy}
      placeholder="Paste a meeting, video, or playlist link" onChange={event => {
        setInput(event.target.value); setConsent(false); setUpgrade(false); setLimit(null); attempt.current = ''
      }} />
    {bot && <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
      Everyone has agreed to let the ScholarCal meeting bot join and record.</label>}
    {input.trim() && !video && !bot && <small>Use a Google Meet, Teams, Zoom, or YouTube link.</small>}
    {video && videoEnabled === false && <small>Video summaries are currently unavailable.</small>}
    {requiresPlan && <p>YouTube summaries are included with Plus and Pro.</p>}
    {(video || bot) && !requiresPlan && <button className="button secondary" disabled={busy || !online || (bot && !consent) || Boolean(video && (jobId || videoEnabled === false))}>
      {busy ? 'Submitting…' : video ? summarizeButtonLabel(video) : 'Invite recording bot'}
    </button>}
    {message && <p role="status">{message}</p>}
    {(requiresPlan || upgrade) && <button type="button" className="button secondary" onClick={onViewPlans}>View plans</button>}
    {limit && <PlanLimitNotice limit={limit} onDismiss={() => setLimit(null)} onViewPlans={onViewPlans} />}
  </form>
}
