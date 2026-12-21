import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LiveTranscriptPollScheduler,
  TranscriptCursor,
  mergeTranscriptSegments,
  type LiveTranscriptSegment,
} from './liveTranscriptSync'

/**
 * PERF-003 (client half): the live transcript panel re-downloaded the whole
 * transcript every 5 s while recording, although realtime inserts were already
 * subscribed and the route accepts `after_index`.
 */

const seg = (segment_index: number, text = `s${segment_index}`): LiveTranscriptSegment => ({ segment_index, text })

describe('mergeTranscriptSegments', () => {
  it('TC-LTX-01: merges by index, sorted, with the incoming row winning (corrections)', () => {
    const merged = mergeTranscriptSegments([seg(2), seg(0)], [seg(1), seg(2, 'corrected')])
    expect(merged.map((s) => s.segment_index)).toEqual([0, 1, 2])
    expect(merged[2].text).toBe('corrected')
  })

  it('TC-LTX-02: returns the same array when nothing changes, so React skips a render', () => {
    const current = [seg(0), seg(1)]
    expect(mergeTranscriptSegments(current, [])).toBe(current)
    expect(mergeTranscriptSegments(current, [seg(1)])).toBe(current)
  })
})

describe('TranscriptCursor', () => {
  it('TC-LTX-03: has no cursor until segment 0 is held, so the first read is complete', () => {
    const cursor = new TranscriptCursor({ gapGraceMs: 1000, now: () => 0 })
    expect(cursor.afterIndex()).toBeNull()
    cursor.observe([0, 1, 2])
    expect(cursor.afterIndex()).toBe(2)
  })

  it('TC-LTX-04: stops at a gap so the missing segment is requested again', () => {
    let t = 0
    const cursor = new TranscriptCursor({ gapGraceMs: 120_000, now: () => t })
    cursor.observe([0, 1, 3, 4]) // 2 is still being transcribed, or was lost
    expect(cursor.afterIndex()).toBe(1)
    t = 60_000
    expect(cursor.afterIndex()).toBe(1)
    cursor.observe([2])
    expect(cursor.afterIndex()).toBe(4)
  })

  it('TC-LTX-05: gives up on a gap after the grace period (silent chunks never produce a row)', () => {
    let t = 0
    const cursor = new TranscriptCursor({ gapGraceMs: 120_000, now: () => t })
    cursor.observe([0, 2])
    expect(cursor.afterIndex()).toBe(0)
    t = 120_001
    expect(cursor.afterIndex()).toBe(2)
  })

  it('TC-LTX-06: a transcript that does not start at 0 still gets a cursor after the grace period', () => {
    let t = 0
    const cursor = new TranscriptCursor({ gapGraceMs: 1000, now: () => t })
    cursor.observe([1, 2])
    expect(cursor.afterIndex()).toBeNull()
    t = 1001
    expect(cursor.afterIndex()).toBe(2)
  })

  it('TC-LTX-07: ignores junk indices', () => {
    const cursor = new TranscriptCursor({ gapGraceMs: 1000, now: () => 0 })
    cursor.observe([0, -1, Number.NaN, 1.5])
    expect(cursor.afterIndex()).toBe(0)
  })
})

describe('LiveTranscriptPollScheduler', () => {
  let hidden = false
  beforeEach(() => { vi.useFakeTimers(); hidden = false })
  afterEach(() => { vi.useRealTimers() })

  function make(realtimeHealthy = false) {
    const poll = vi.fn(() => Promise.resolve())
    const scheduler = new LiveTranscriptPollScheduler({
      poll,
      isHidden: () => hidden,
      healthyIntervalMs: 30_000,
      degradedIntervalMs: 5_000,
      realtimeHealthy,
    })
    return { poll, scheduler }
  }

  it('TC-LTX-08: polls every 5 s while realtime is not subscribed', async () => {
    const { poll, scheduler } = make(false)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(poll).toHaveBeenCalledTimes(3)
    scheduler.stop()
  })

  it('TC-LTX-09: drops to a 30 s safety poll while realtime is healthy', async () => {
    const { poll, scheduler } = make(true)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('TC-LTX-10: catches up immediately when realtime health changes, then uses the new interval', async () => {
    const { poll, scheduler } = make(true)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(poll).toHaveBeenCalledTimes(0)
    scheduler.setRealtimeHealthy(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).toHaveBeenCalledTimes(2)
    scheduler.setRealtimeHealthy(false) // no change: no extra poll
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('TC-LTX-11: does not poll while the tab is hidden, and reconciles on return', async () => {
    const { poll, scheduler } = make(false)
    scheduler.start()
    hidden = true
    scheduler.handleVisibilityChange()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).toHaveBeenCalledTimes(0)
    hidden = false
    scheduler.handleVisibilityChange()
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('TC-LTX-12: never overlaps polls', async () => {
    let release: () => void = () => {}
    const poll = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const scheduler = new LiveTranscriptPollScheduler({
      poll, isHidden: () => false, healthyIntervalMs: 30_000, degradedIntervalMs: 5_000, realtimeHealthy: false,
    })
    scheduler.start()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).toHaveBeenCalledTimes(1)
    scheduler.setRealtimeHealthy(true) // would poll now, but one is in flight
    await vi.advanceTimersByTimeAsync(20_000)
    expect(poll).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(poll).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('TC-LTX-13: stop cancels everything', async () => {
    const { poll, scheduler } = make(false)
    scheduler.start()
    scheduler.stop()
    scheduler.handleVisibilityChange()
    scheduler.setRealtimeHealthy(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).not.toHaveBeenCalled()
  })
})
