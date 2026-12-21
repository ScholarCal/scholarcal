'use client'

/**
 * Video summarization, extracted from the meetings page onto its own surface.
 *
 * It was a card wedged between the recorder controls and the meeting list, which
 * made the meetings page about two unrelated things and pushed the actual
 * meetings below the fold. Nothing about the pipeline changes — the same
 * `/api/meetings/youtube/*` routes, still landing as meeting sessions — only
 * where it is launched from.
 *
 * One real fix comes with the move. The playlist job id lived in component
 * state, so navigating away lost every trace of a job that was still running on
 * the server; the progress line simply vanished and a finished job looked
 * identical to a dropped one. The id is now persisted and polling resumes on
 * mount (`MTG-005`: the in-progress state must always terminate visibly).
 *
 * The request/polling logic now lives in `useYouTubeSummaryJob`, shared with
 * the Meetings start area, where a pasted YouTube link summarizes instead of
 * recording (MTG-020).
 */

import { CreditHint } from '@/components/credits/Credits'
import { useCallback, useRef, useState } from 'react'
import { Link2, Youtube } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { PLAYLIST_MAX_ITEMS, useYouTubeSummaryJob } from './useYouTubeSummaryJob'
import { YouTubeJobProgress } from './YouTubeJobProgress'

type SummarizedVideo = {
  id: string
  title: string
  summary: string | null
}

export function VideoSummaryPanel() {
  const [videoUrl, setVideoUrl] = useState('')
  const [playlistUrl, setPlaylistUrl] = useState('')
  const [results, setResults] = useState<SummarizedVideo[]>([])

  // Guards against a slow detail fetch appending a video twice when polling and
  // a direct summarize land on the same id.
  const knownResultIds = useRef(new Set<string>())

  const addResult = useCallback(async (meetingId: string) => {
    if (knownResultIds.current.has(meetingId)) return
    knownResultIds.current.add(meetingId)
    try {
      const response = await fetch(`/api/meetings/${meetingId}`, { credentials: 'include' })
      if (!response.ok) return
      const body = await response.json() as {
        data?: { id: string; title: string; summary_markdown?: string | null }
      }
      if (!body.data) return
      setResults((previous) => [
        { id: body.data!.id, title: body.data!.title, summary: body.data!.summary_markdown ?? null },
        ...previous,
      ])
    } catch {
      // A summary that cannot be shown here is still saved on the meeting.
      knownResultIds.current.delete(meetingId)
    }
  }, [])

  const { job, jobItems, jobRunning, working, error, summarizeVideo, summarizePlaylist } = useYouTubeSummaryJob({
    onMeetingReady: (meetingId) => { void addResult(meetingId) },
  })
  const videoWorking = working === 'video'
  const playlistWorking = working === 'playlist'
  const videoError = error?.kind === 'video' ? error.message : null
  const playlistError = error?.kind === 'playlist' ? error.message : null

  const submitVideo = async () => {
    if (!videoUrl.trim()) {
      toast({ title: 'Missing URL', description: 'Paste a YouTube link first.', variant: 'destructive' })
      return
    }
    if (await summarizeVideo(videoUrl)) setVideoUrl('')
  }

  const submitPlaylist = async () => {
    if (!playlistUrl.trim()) {
      toast({ title: 'Missing playlist URL', description: 'Paste a YouTube playlist link first.', variant: 'destructive' })
      return
    }
    if (await summarizePlaylist(playlistUrl)) setPlaylistUrl('')
  }

  return (
    <div className="h-full p-4 md:p-6 space-y-4">
      <Card data-tour="videos-summarize">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Youtube className="h-5 w-5" />
            Video Summaries
          </CardTitle>
          <CardDescription>
            Turn a lecture recording, talk, or playlist on YouTube into a transcript and summary.
            You can also paste a YouTube link into the link field on the Meetings page.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="videoUrl">Summarize a video</label> <CreditHint kind="youtube_summary" />
            <div className="flex flex-wrap gap-2">
              <Input
                id="videoUrl"
                name="videoUrl"
                className="min-w-[16rem] flex-1"
                placeholder="https://www.youtube.com/watch?v=..."
                value={videoUrl}
                onChange={(event) => setVideoUrl(event.target.value)}
              />
              <Button
                type="button"
                onClick={() => void submitVideo()}
                disabled={videoWorking || !videoUrl.trim()}
              >
                <Link2 className="mr-1.5 h-4 w-4" />
                {videoWorking ? 'Summarizing…' : 'Summarize'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Captions are used when the video has them. When it does not, ScholarCal transcribes the
              audio in the background, which takes longer.
            </p>
            {videoError && (
              <p className="text-xs text-destructive" role="alert">{videoError}</p>
            )}
          </div>

          <div className="space-y-2 border-t pt-5">
            <label className="text-sm font-medium" htmlFor="playlistUrl">Summarize a playlist</label> <CreditHint kind="youtube_summary" />
            <div className="flex flex-wrap gap-2">
              <Input
                id="playlistUrl"
                name="playlistUrl"
                className="min-w-[16rem] flex-1"
                placeholder="https://www.youtube.com/playlist?list=..."
                value={playlistUrl}
                onChange={(event) => setPlaylistUrl(event.target.value)}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => void submitPlaylist()}
                disabled={playlistWorking || !playlistUrl.trim()}
              >
                {playlistWorking ? 'Queueing…' : 'Queue playlist'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Up to {PLAYLIST_MAX_ITEMS} videos per playlist. Processing continues in the background —
              you can close this page and come back.
            </p>
            {playlistError && (
              <p className="text-xs text-destructive" role="alert">{playlistError}</p>
            )}
          </div>

          {job && <YouTubeJobProgress job={job} jobItems={jobItems} running={jobRunning} />}
        </CardContent>
      </Card>

      {results.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Summarized in this session</CardTitle>
            <CardDescription>
              Each one is saved and stays available alongside your meetings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {results.map((video) => (
              <section key={video.id} className="space-y-1 border-b pb-4 last:border-b-0 last:pb-0">
                <h3 className="text-sm font-medium">{video.title}</h3>
                {video.summary ? (
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">{video.summary}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">Summary still generating…</p>
                )}
              </section>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
