import { describe, expect, it } from 'vitest'
import {
  buildBookingContactClarificationMessage,
  buildBookingContractResolutionPayload,
  buildBookingDurationClarificationMessage,
  buildBookingPreferredWindowClarificationMessage,
  extractDurationMinutes,
  inferPreferredDates,
  inferPreferredTimeOfDay,
  resolveBookingIntentFromContract,
} from './bookingClarifications'

describe('bookingClarifications', () => {
  it('extracts explicit minute and hour durations', () => {
    expect(extractDurationMinutes('60 minutes each')).toBe(60)
    expect(extractDurationMinutes('1 hour')).toBe(60)
    expect(extractDurationMinutes('an hour and a half')).toBe(90)
  })

  it('infers preferred dates and time of day from follow-up replies', () => {
    expect(inferPreferredDates('tomorrow afternoon', '2026-03-16')).toEqual(['2026-03-17'])
    expect(inferPreferredDates('next week', '2026-03-16')).toEqual([
      '2026-03-23',
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
      '2026-03-27',
    ])
    expect(inferPreferredTimeOfDay('Friday morning works')).toBe('morning')
    expect(inferPreferredTimeOfDay('tomorrow afternoon')).toBe('afternoon')
  })

  it('resolves a duration clarification contract deterministically', () => {
    const resolved = resolveBookingIntentFromContract('60 minutes each', 'booking_duration', {
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: null,
      preferred_dates: ['2026-03-18'],
    }, '2026-03-16')

    expect(resolved?.duration_minutes).toBe(60)
    expect(resolved?.with).toBe('bob@example.com')
  })

  it('resolves a contact clarification contract from exact candidate match or email', () => {
    const byName = resolveBookingIntentFromContract('Bob Smith', 'booking_contact', {
      action: 'negotiate_meeting',
      with: 'Bob',
      title: 'Project sync',
      candidate_contacts: [
        { id: 'c1', name: 'Bob Smith', email: 'bob@example.com' },
        { id: 'c2', name: 'Bob Jones', email: 'bob.jones@example.com' },
      ],
    }, '2026-03-16')

    expect(byName?.with).toBe('bob@example.com')

    const byEmail = resolveBookingIntentFromContract('use alice@example.com', 'booking_contact', {
      action: 'negotiate_meeting',
      with: 'Alice',
      title: 'Project sync',
    }, '2026-03-16')

    expect(byEmail?.with).toBe('alice@example.com')
  })

  it('resolves a preferred window clarification contract deterministically', () => {
    const resolved = resolveBookingIntentFromContract('tomorrow afternoon', 'booking_preferred_window', {
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: 30,
    }, '2026-03-16')

    expect(resolved?.preferred_dates).toEqual(['2026-03-17'])
    expect(resolved?.preferred_time_of_day).toBe('afternoon')
  })

  it('merges extra booking details from a single clarification reply', () => {
    const resolved = resolveBookingIntentFromContract('45 minutes tomorrow afternoon', 'booking_duration', {
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: null,
      preferred_dates: [],
      preferred_time_of_day: null,
    }, '2026-03-16')

    expect(resolved?.duration_minutes).toBe(45)
    expect(resolved?.preferred_dates).toEqual(['2026-03-17'])
    expect(resolved?.preferred_time_of_day).toBe('afternoon')
  })

  it('does not resolve a stale contract from an unrelated, longer follow-up message', () => {
    // Regression: a pending "when should I schedule dinner with Hanna" contract
    // must not be silently reused for a later, unrelated request just because
    // that request also happens to contain date/time words.
    const staleContract = {
      action: 'negotiate_meeting' as const,
      with: 'hanna@example.com',
      title: 'Dinner with Hanna',
      duration_minutes: 90,
      preferred_dates: [],
      preferred_time_of_day: null,
    }

    const unrelated = resolveBookingIntentFromContract(
      'search the Boca Tri-Rail schedule and schedule the two trains leaving after 3pm, I can go on either one',
      'booking_preferred_window',
      staleContract,
      '2026-03-16',
    )
    expect(unrelated).toBeNull()

    // A short direct answer still resolves normally.
    const direct = resolveBookingIntentFromContract('Friday morning', 'booking_preferred_window', staleContract, '2026-03-16')
    expect(direct?.preferred_time_of_day).toBe('morning')

    // A longer message that explicitly stays on-topic still resolves.
    const onTopic = resolveBookingIntentFromContract(
      'actually for dinner with Hanna can we do Friday morning instead of what I said before',
      'booking_preferred_window',
      staleContract,
      '2026-03-16',
    )
    expect(onTopic?.preferred_time_of_day).toBe('morning')
  })

  it('builds explicit booking clarification prompts and resolution payloads', () => {
    expect(buildBookingDurationClarificationMessage({ title: 'Project sync', with: 'Bob' })).toContain('How long')
    expect(buildBookingContactClarificationMessage({
      with: 'Bob',
      candidate_contacts: [
        { id: 'c1', name: 'Bob Smith', email: 'bob@example.com' },
        { id: 'c2', name: 'Bob Jones', email: 'bob.jones@example.com' },
      ],
    })).toContain('multiple contacts')
    expect(buildBookingPreferredWindowClarificationMessage({ title: 'Project sync', with: 'Bob' })).toContain('What day or time window')

    expect(buildBookingContractResolutionPayload('booking_duration', {
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: 45,
    })).toEqual({
      action: 'negotiate_meeting',
      duration_minutes: 45,
    })
  })
})
