import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AUDIO_ROUTE_MAX_DURATION_SECONDS,
  AUDIO_SEGMENT_LEASE_SECONDS,
  isLeaseSafeForFunctionTimeout,
  retryDelayMs,
} from './audioSegmentLease'

/**
 * ACC-MTG-003 / MTG-003.
 *
 * "Recording save needs retry" was unrecoverable because a transcription claim
 * took a 15-minute lease inside a function that lives at most 60 seconds. When
 * the platform killed the request mid-transcription the job stayed `processing`,
 * and every retry — automatic or user-initiated — was refused as already in
 * progress for the rest of that quarter hour.
 */

describe('ACC-MTG-003: claim lease vs function lifetime', () => {
  it('rejects a lease that outlives the function by more than a margin', () => {
    // The shipped bug: 15 minutes of exclusivity held by a 60-second request.
    expect(isLeaseSafeForFunctionTimeout(15 * 60, 60)).toBe(false)
  })

  it('rejects a lease shorter than the function, which would allow double billing', () => {
    // Two live attempts could both call the transcription provider.
    expect(isLeaseSafeForFunctionTimeout(30, 60)).toBe(false)
    expect(isLeaseSafeForFunctionTimeout(60, 60)).toBe(false)
  })

  it('accepts the configured lease', () => {
    expect(isLeaseSafeForFunctionTimeout(AUDIO_SEGMENT_LEASE_SECONDS, AUDIO_ROUTE_MAX_DURATION_SECONDS)).toBe(true)
  })

  it('makes a dead attempt reclaimable within a wait a person will tolerate', () => {
    expect(AUDIO_SEGMENT_LEASE_SECONDS).toBeLessThanOrEqual(120)
    expect(AUDIO_SEGMENT_LEASE_SECONDS).toBeGreaterThan(AUDIO_ROUTE_MAX_DURATION_SECONDS)
  })

  it('rejects nonsense lease values', () => {
    for (const bad of [0, -60, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isLeaseSafeForFunctionTimeout(bad, 60)).toBe(false)
    }
  })
})

describe('ACC-MTG-003: the lease constant matches what is deployed', () => {
  const migration = readFileSync(
    resolve(process.cwd(), 'supabase/migrations_archive/20260731090000_audio_segment_lease_matches_function_timeout.sql'),
    'utf8',
  )

  // The rewrite is expressed as a SQL string literal, so quotes appear doubled
  // in the file. Compare on a normalised copy rather than on the raw text.
  const normalised = migration.replace(/''/g, "'")

  it('rewrites the 15-minute lease', () => {
    expect(normalised).toContain("interval '15 minutes'") // the value being replaced
    expect(normalised).toMatch(/replace\([\s\S]*15 minutes[\s\S]*90 seconds/)
  })

  it('targets the same lease length this module declares', () => {
    expect(normalised).toContain(`interval '${AUDIO_SEGMENT_LEASE_SECONDS} seconds'`)
  })

  it('frees segments already stranded by the old lease', () => {
    expect(migration).toContain('lease_expired_before_settlement')
  })

  it('the audio route still declares the maxDuration this lease is sized against', () => {
    const route = readFileSync(
      resolve(process.cwd(), 'app/api/meetings/[meetingId]/audio/route.ts'),
      'utf8',
    )
    expect(route).toContain(`export const maxDuration = ${AUDIO_ROUTE_MAX_DURATION_SECONDS}`)
  })
})

describe('ACC-MTG-003: retry pacing', () => {
  it('honours a server Retry-After', () => {
    expect(retryDelayMs(5, 0)).toBe(5_000)
  })

  it('never returns below a second, so a retry loop cannot spin', () => {
    expect(retryDelayMs(0, 0)).toBeGreaterThanOrEqual(1_000)
    expect(retryDelayMs(-10, 0)).toBeGreaterThanOrEqual(1_000)
  })

  it('backs off when the server gave no usable hint', () => {
    expect(retryDelayMs(null, 0)).toBeLessThan(retryDelayMs(null, 3))
  })

  it('never waits longer than the lease itself', () => {
    expect(retryDelayMs(99_999, 0)).toBe(AUDIO_SEGMENT_LEASE_SECONDS * 1_000)
  })
})
