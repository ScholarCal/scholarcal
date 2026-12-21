import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync(new URL('../../app/(app)/meetings/page.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('../../src/components/videos/VideoSummaryPanel.tsx', import.meta.url), 'utf8')

describe('YouTube in the Meetings start area (MTG-020)', () => {
  it('TC-MTG-YTSTART-01: detection is behind the video-summaries flag, so with it off the field stays a plain recorder link', () => {
    expect(page).toContain('const buildVideoSummariesEnabled = isVideoSummariesEnabled()')
    expect(page).toContain('const videoSummariesEnabled = resolveVideoSummariesEnabled(serverVideoSummaries, buildVideoSummariesEnabled)')
    expect(page).toContain('videoSummariesEnabled ? detectYouTubeLink(meetingUrl) : null')
  })

  it('TC-MTG-YTSTART-02: a YouTube link swaps Start recording for Summarize video/playlist on the existing job flow', () => {
    expect(page).toMatch(/\{youtubeLink \? \(\s*<Button/)
    expect(page).toContain('summarizeButtonLabel(youtubeLink)')
    expect(page).toContain("'Start recording'")
    expect(page).toContain('youtube.summarizePlaylist(youtubeLink.url)')
    expect(page).toContain('youtube.summarizeVideo(youtubeLink.url)')
    expect(page).toContain('<YouTubeJobProgress')
  })

  it('TC-MTG-YTSTART-03: Free sees an upgrade hint instead of a working button', () => {
    expect(page).toContain("youtubeAccess === 'upgrade'")
    expect(page).toContain('href="/pricing"')
    expect(page).toContain("disabled={youtube.working !== null || youtubeAccess === 'upgrade'}")
  })

  it('TC-MTG-YTSTART-04: the /videos page runs the same shared hook', () => {
    expect(panel).toContain('useYouTubeSummaryJob(')
    expect(panel).toContain('<YouTubeJobProgress')
  })
})
