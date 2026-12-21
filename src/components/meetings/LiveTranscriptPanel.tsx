'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { InsightModePicker, useInsightMode } from './InsightModePicker'
import { useRecording } from './RecordingProvider'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { createClient } from '@/lib/supabase/client'
import { simpleMarkdownToHtml } from '@/lib/simpleMarkdown'
import {
  LiveTranscriptPollScheduler,
  TranscriptCursor,
  mergeTranscriptSegments,
  type LiveTranscriptSegment,
} from '@/lib/meetings/liveTranscriptSync'
import { latestTranscriptMs } from '@/lib/meetings/lectureNotes'

type QuestionState = { loading: boolean; answer: string | null; error: boolean }

type TranscriptSegment = LiveTranscriptSegment

type Insights = {
  topics: string[]
  action_items: string[]
  questions: string[]
}

type Props = {
  meetingId: string
  isRecording: boolean
}

function formatTimestamp(ms: number | null | undefined): string {
  if (!ms) return ''
  const totalSec = Math.floor(ms / 1000)
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${min}:${sec.toString().padStart(2, '0')}`
}

export function LiveTranscriptPanel({ meetingId, isRecording }: Props) {
  const picker = useInsightMode()
  const { mode } = picker
  const { captions } = useRecording()
  const showCaptions = isRecording && !captions.notice && Boolean(captions.partial || captions.committed.length)
  const [segments, setSegments] = useState<TranscriptSegment[]>([])
  const [insights, setInsights] = useState<Insights | null>(null)
  const [analyzingInsights, setAnalyzingInsights] = useState(false)
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, QuestionState>>({})
  const [openQuestions, setOpenQuestions] = useState<Set<string>>(new Set())
  const scrollRef = useRef<HTMLDivElement>(null)
  const insightsRequest = useRef<AbortController | null>(null)
  const insightsFetchedForCountRef = useRef(0)

  const cursorRef = useRef(new TranscriptCursor())
  const schedulerRef = useRef<LiveTranscriptPollScheduler | null>(null)
  const realtimeHealthyRef = useRef(false)

  // A different meeting starts from nothing: neither its segments nor its
  // cursor carry over.
  useEffect(() => {
    cursorRef.current = new TranscriptCursor()
    setInsights(null)
    insightsFetchedForCountRef.current = 0
    setSegments([])
  }, [meetingId])

  const applySegments = useCallback((rows: TranscriptSegment[]) => {
    if (rows.length === 0) return
    cursorRef.current.observe(rows.map((row) => row.segment_index))
    setSegments((current) => {
      const next = mergeTranscriptSegments(current, rows)
      return next
    })
  }, [])

  /**
   * Read the durable transcript. `incremental` asks only for what follows the
   * contiguous prefix already held (see TranscriptCursor); `full` re-reads it
   * all, which picks up corrections to earlier segments.
   */
  const reconcileSegments = useCallback(async (mode: 'full' | 'incremental') => {
    try {
      const after = mode === 'incremental' ? cursorRef.current.afterIndex() : null
      const query = after === null ? '' : `?after_index=${after}`
      const response = await fetch(`/api/meetings/${meetingId}/transcript${query}`, { credentials: 'include' })
      if (!response.ok) return
      const body = await response.json()
      applySegments((body.data ?? []) as TranscriptSegment[])
    } catch {
      // Realtime remains primary; reconciliation is deliberately best effort.
    }
  }, [meetingId, applySegments])

  // Realtime sockets and browser timers can be suspended while a tab or app is
  // backgrounded. Read the whole transcript on mount and when recording starts
  // or stops (the final read catches late corrections); while recording, a
  // scheduler backstops realtime with small incremental reads — every 30 s
  // while the socket is subscribed, every 5 s while it is not, none while the
  // tab is hidden, and immediately when the tab comes back.
  useEffect(() => {
    void reconcileSegments('full')
    if (!isRecording) return
    const scheduler = new LiveTranscriptPollScheduler({
      poll: () => reconcileSegments('incremental'),
      isHidden: () => document.visibilityState === 'hidden',
      realtimeHealthy: realtimeHealthyRef.current,
    })
    schedulerRef.current = scheduler
    scheduler.start()
    const onVisibility = () => scheduler.handleVisibilityChange()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onVisibility)
    return () => {
      scheduler.stop()
      if (schedulerRef.current === scheduler) schedulerRef.current = null
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onVisibility)
    }
  }, [isRecording, reconcileSegments])

  // Realtime: new segments, and re-transcribed ones (an upsert on an existing
  // index arrives as UPDATE).
  useEffect(() => {
    const supabase = createClient()
    const filter = `meeting_id=eq.${meetingId}`
    const onRow = (payload: { new: unknown }) => {
      const row = payload.new as TranscriptSegment
      if (typeof row?.segment_index !== 'number') return
      applySegments([row])
    }
    const channel = supabase
      .channel(`transcript:${meetingId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'meeting_transcript_segments', filter }, onRow)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'meeting_transcript_segments', filter }, onRow)
      .subscribe((status) => {
        const healthy = status === 'SUBSCRIBED'
        realtimeHealthyRef.current = healthy
        schedulerRef.current?.setRealtimeHealthy(healthy)
      })

    return () => {
      realtimeHealthyRef.current = false
      schedulerRef.current?.setRealtimeHealthy(false)
      void supabase.removeChannel(channel)
    }
  }, [meetingId, applySegments])

  // Auto-scroll to bottom
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [segments.length, captions.partial, captions.committed.length])

  useEffect(() => {
    insightsFetchedForCountRef.current = 0
    setInsights(null)
    setAnalyzingInsights(false)
    return () => insightsRequest.current?.abort()
  }, [mode, meetingId])

  useEffect(() => {
    if (!segments.length || (insightsFetchedForCountRef.current > 0 &&
        segments.length < insightsFetchedForCountRef.current + 3)) return
    insightsFetchedForCountRef.current = segments.length
    insightsRequest.current?.abort()
    const request = new AbortController()
    insightsRequest.current = request
    setAnalyzingInsights(true)
    async function analyze() {
      try {
        const res = await fetch(`/api/meetings/${meetingId}/insights`, {
          method: 'POST', signal: request.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, transcript_text: segments.map(s => s.text).join(' '), transcript_ms: latestTranscriptMs(segments) }),
        })
        if (!res.ok) return
        const body = await res.json()
        if (!request.signal.aborted && body.insights) setInsights(body.insights)
      } catch { /* Keep transcription running while insights are unavailable. */ }
      finally { if (!request.signal.aborted) setAnalyzingInsights(false) }
    }
    void analyze()
  }, [mode, meetingId, segments])

  const handleAskQuestion = useCallback(async (question: string) => {
    const existing = questionAnswers[question]
    if (existing?.loading) return
    if (existing?.answer) {
      // Toggle open/closed if already answered
      setOpenQuestions((prev) => {
        const next = new Set(prev)
        if (next.has(question)) next.delete(question)
        else next.add(question)
        return next
      })
      return
    }

    setQuestionAnswers((prev) => ({
      ...prev,
      [question]: { loading: true, answer: null, error: false },
    }))

    try {
      const transcript = segments.map((s) => s.text).join(' ')
      const res = await fetch(`/api/meetings/${meetingId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ question, transcript_text: transcript, transcript_ms: latestTranscriptMs(segments) }),
      })

      if (!res.ok) throw new Error('Request failed')
      const body = await res.json()

      setQuestionAnswers((prev) => ({
        ...prev,
        [question]: { loading: false, answer: body.answer, error: false },
      }))
      setOpenQuestions((prev) => new Set(prev).add(question))
    } catch {
      setQuestionAnswers((prev) => ({
        ...prev,
        [question]: { loading: false, answer: null, error: true },
      }))
    }
  }, [questionAnswers, segments, meetingId])

  const retryQuestion = useCallback((question: string) => {
    setQuestionAnswers((prev) => {
      const next = { ...prev }
      delete next[question]
      return next
    })
    void handleAskQuestion(question)
  }, [handleAskQuestion])

  const hasInsights = insights && (
    insights.topics.length > 0 ||
    insights.action_items.length > 0 ||
    insights.questions.length > 0
  )

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {/* Transcript column */}
      <Card className="flex flex-col">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            Transcript
            {isRecording && (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-normal text-red-600">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
                Live
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 min-h-0">
          <div
            ref={scrollRef}
            className="h-[300px] overflow-y-auto space-y-2 rounded-md border bg-muted/30 p-3 text-sm"
          >
             {captions.notice && <p role="status" className="text-xs text-muted-foreground">{captions.notice}</p>}
            {showCaptions ? (
              <div>{captions.committed.map((line, i) => <p key={i}>{line}</p>)}
                <p className="text-muted-foreground">{captions.partial}</p></div>
            ) : segments.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">
                {captions.notice ? 'Waiting for the saved transcript…' : 'Listening... transcript will appear as you speak'}
              </p>
            ) : (
              segments.map((seg) => (
                <div key={seg.segment_index} className="flex gap-2">
                  <span className="shrink-0 text-[10px] font-mono text-muted-foreground tabular-nums pt-0.5">
                    {formatTimestamp(seg.started_at_ms)}
                  </span>
                  <span>
                    {seg.speaker_label && (
                      <span className="font-medium text-xs text-primary mr-1">
                        {seg.speaker_label}:
                      </span>
                    )}
                    {seg.text}
                  </span>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      {/* Insights column */}
      <Card className="flex flex-col">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            Live Insights
            {analyzingInsights && (
              <span className="text-[10px] font-normal text-muted-foreground animate-pulse">
                Analyzing...
              </span>
            )}
          </CardTitle>
          <InsightModePicker {...picker} />
        </CardHeader>
        <CardContent className="flex-1 min-h-0">
          <div className="h-[300px] overflow-y-auto space-y-4 rounded-md border bg-muted/30 p-3 text-sm">
            {!hasInsights ? (
              <p className="text-muted-foreground text-center py-8">
                Insights will appear after a few transcript segments
              </p>
            ) : (
              <>
                {insights!.topics.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                      Topics
                    </h4>
                    <ul className="space-y-0.5">
                      {insights!.topics.map((t, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
                          {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {insights!.action_items.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                      Action Items
                    </h4>
                    <ul className="space-y-0.5">
                      {insights!.action_items.map((a, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          {a}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {insights!.questions.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                      Questions
                    </h4>
                    <ul className="space-y-1">
                      {insights!.questions.map((q, i) => {
                        const qa = questionAnswers[q]
                        const isOpen = openQuestions.has(q)
                        return (
                          <li key={i}>
                            <Collapsible open={isOpen}>
                              <CollapsibleTrigger asChild>
                                <button
                                  className="flex items-start gap-1.5 w-full text-left hover:bg-muted/50 rounded px-1 py-0.5 transition-colors cursor-pointer"
                                  onClick={() => handleAskQuestion(q)}
                                  disabled={qa?.loading}
                                >
                                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-purple-500" />
                                  <span className="flex-1">
                                    {q}
                                    {qa?.loading && (
                                      <span className="ml-2 text-[10px] text-muted-foreground animate-pulse">
                                        Thinking...
                                      </span>
                                    )}
                                  </span>
                                </button>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                {qa?.answer && (
                                  <div
                                    className="ml-3 mt-1 mb-2 p-2 rounded bg-purple-50 dark:bg-purple-950/30 text-xs border border-purple-200 dark:border-purple-800 [&_.sc-code-block]:bg-muted [&_.sc-code-block]:rounded [&_.sc-code-block]:p-2 [&_.sc-code-block]:my-1 [&_.sc-code-block]:overflow-x-auto [&_.sc-code-block]:text-[11px] [&_.sc-inline-code]:bg-muted [&_.sc-inline-code]:rounded [&_.sc-inline-code]:px-1 [&_.sc-list]:ml-4 [&_.sc-list]:my-1 [&_ul.sc-list]:list-disc [&_ol.sc-list]:list-decimal"
                                    dangerouslySetInnerHTML={{
                                      __html: simpleMarkdownToHtml(qa.answer),
                                    }}
                                  />
                                )}
                                {qa?.error && (
                                  <p className="ml-3 mt-1 text-xs text-red-500">
                                    Failed to get answer.{' '}
                                    <button className="underline cursor-pointer" onClick={() => retryQuestion(q)}>
                                      Retry
                                    </button>
                                  </p>
                                )}
                              </CollapsibleContent>
                            </Collapsible>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
