import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearPersistedJobId,
  describeJobItems,
  describeJobProgress,
  describeYouTubeFailure,
  isTerminalJobStatus,
  persistJobId,
  readPersistedJobId,
} from './summaryJob'

function memoryStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
    raw: store,
  }
}

describe('describeYouTubeFailure', () => {
  it('TC-VID-01: names the specific reason a video could not be summarized', () => {
    // MTG-005: a terminal outcome has to say which problem occurred, because
    // "no captions" and "invalid URL" have different fixes.
    expect(describeYouTubeFailure('YOUTUBE_INVALID_URL')).toMatch(/valid YouTube URL/i)
    expect(describeYouTubeFailure('YOUTUBE_TRANSCRIPT_UNAVAILABLE')).toMatch(/captions/i)
    expect(describeYouTubeFailure('YOUTUBE_FALLBACK_DOWNLOAD_FAILED')).toMatch(/audio extraction/i)
    expect(describeYouTubeFailure('YOUTUBE_FALLBACK_TRANSCRIBE_FAILED')).toMatch(/transcription failed/i)
    expect(describeYouTubeFailure('USAGE_LIMIT_REACHED')).toMatch(/limit/i)
  })

  it("TC-VID-02: prefers the server's own wording for a code it does not know", () => {
    expect(describeYouTubeFailure('SOMETHING_NEW', 'Playlist is private.')).toBe('Playlist is private.')
    expect(describeYouTubeFailure(undefined, '   ')).toMatch(/could not summarize/i)
    expect(describeYouTubeFailure(undefined)).toMatch(/could not summarize/i)
  })
})

describe('isTerminalJobStatus', () => {
  it('TC-VID-03: stops polling only once the job is actually finished', () => {
    expect(isTerminalJobStatus('completed')).toBe(true)
    expect(isTerminalJobStatus('failed')).toBe(true)
    expect(isTerminalJobStatus('cancelled')).toBe(true)
    expect(isTerminalJobStatus('queued')).toBe(false)
    expect(isTerminalJobStatus('processing')).toBe(false)
    expect(isTerminalJobStatus(null)).toBe(false)
    expect(isTerminalJobStatus(undefined)).toBe(false)
  })
})

describe('job persistence', () => {
  let storage: ReturnType<typeof memoryStorage>

  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal('window', { localStorage: storage })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('TC-VID-04: remembers a running job so leaving the page does not lose it', () => {
    persistJobId('job-1')
    expect(readPersistedJobId()).toBe('job-1')
    clearPersistedJobId()
    expect(readPersistedJobId()).toBeNull()
  })

  it('TC-VID-05: trusts nothing but the id, since counts move on without us', () => {
    storage.setItem('scholarcal.videos.playlist_job', JSON.stringify({
      id: 'job-2',
      processed_items: 99,
      status: 'completed',
    }))
    // Only the id comes back; progress is always re-read from the server.
    expect(readPersistedJobId()).toBe('job-2')
  })

  it('TC-VID-06: survives storage holding something unusable', () => {
    storage.setItem('scholarcal.videos.playlist_job', 'not json')
    expect(readPersistedJobId()).toBeNull()

    storage.setItem('scholarcal.videos.playlist_job', JSON.stringify({ id: 42 }))
    expect(readPersistedJobId()).toBeNull()

    storage.setItem('scholarcal.videos.playlist_job', JSON.stringify({ id: '' }))
    expect(readPersistedJobId()).toBeNull()
  })

  it('TC-VID-07: is inert on the server, where there is no window', () => {
    vi.unstubAllGlobals()
    expect(readPersistedJobId()).toBeNull()
    expect(() => persistJobId('job-3')).not.toThrow()
    expect(() => clearPersistedJobId()).not.toThrow()
  })
})

describe('describeJobProgress', () => {
  it('TC-VID-08: reports counts, and stays readable before the total is known', () => {
    expect(describeJobProgress({
      id: 'abcdef1234', status: 'processing',
      total_items: 8, processed_items: 3, succeeded_items: 2, failed_items: 1,
    })).toBe('Job abcdef12… · processing · 3/8 processed · 2 summarized · 1 failed')

    // A freshly queued playlist has not been expanded yet, so the total is 0.
    expect(describeJobProgress({
      id: 'abcdef1234', status: 'queued',
      total_items: 0, processed_items: 0, succeeded_items: 0, failed_items: 0,
    })).toBe('Job abcdef12… · queued · 0/? processed')
  })
})

describe('describeJobItems (MTG-019)', () => {
  it('TC-VID-ITEMS-01: gives each video its own state, and every failed video its reason', () => {
    const items = describeJobItems([
      { video_id: 'a', title: 'Lecture 1', status: 'completed', meeting_id: 'm1', error: null },
      { video_id: 'b', title: 'Lecture 2', status: 'failed', meeting_id: null, error: 'That video is private, removed, or not available in this region.' },
      { video_id: 'c', title: '', status: 'processing' },
      { video_id: 'd', title: 'Lecture 4', status: 'queued' },
      { video_id: 'e', title: 'Lecture 5', status: 'failed', error: '  ' },
    ])

    expect(items.map((item) => [item.title, item.state, item.label])).toEqual([
      ['Lecture 1', 'completed', 'Summarized'],
      ['Lecture 2', 'failed', 'Failed'],
      ['c', 'processing', 'Transcribing'],
      ['Lecture 4', 'queued', 'Waiting'],
      ['Lecture 5', 'failed', 'Failed'],
    ])
    expect(items[0].meetingId).toBe('m1')
    expect(items[1].reason).toBe('That video is private, removed, or not available in this region.')
    expect(items[4].reason).toBe('No reason was recorded for this failure.')
    expect(items.filter((item) => item.state !== 'failed').every((item) => item.reason === null)).toBe(true)
  })

  it('TC-VID-ITEMS-02: tolerates a missing items array', () => {
    expect(describeJobItems(undefined)).toEqual([])
  })
})

describe('YouTube job per-item progress (MTG-019)', () => {
  // The polling moved into a hook shared by /videos and Meetings (MTG-020);
  // the rendering into YouTubeJobProgress.
  const hook = readFileSync(new URL('../../src/components/videos/useYouTubeSummaryJob.ts', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../../src/components/videos/YouTubeJobProgress.tsx', import.meta.url), 'utf8')

  it('TC-VID-ITEMS-03: renders every polled item with its label and failure reason', () => {
    expect(hook).toContain('setJobItems(body.items ?? [])')
    expect(panel).toContain('describeJobItems(jobItems)')
    expect(panel).toMatch(/itemProgress\.map\(\(item\) =>/)
    expect(panel).toMatch(/\{item\.label\}/)
    expect(panel).toMatch(/item\.reason &&/)
  })
})
