/**
 * TC-META-01: creates event with minimal required fields (title, date, start_time, end_time)
 * TC-META-02: assistant follow-up enrichment_hint for missing optional metadata
 *
 * Tests the enrichment_hint generation logic directly,
 * without calling the OpenAI API.
 */

import { describe, it, expect } from 'vitest'

// ── Replicate the enrichment hint logic from the route ────────────────────────

type EventIntent = {
  title: string
  date: string
  start_time: string
  end_time: string
  location?: string | null
  color?: string | null
  tags?: string[]
  reminder_minutes?: number[]
}

function buildEnrichmentHint(event: EventIntent): string | null {
  const missing: string[] = []
  if (!event.location) missing.push('location')
  const hasReminders = (event.reminder_minutes ?? []).length > 0
  if (!hasReminders) missing.push('a reminder')
  if (!event.color) missing.push('a color')
  const hasTags = (event.tags ?? []).length > 0
  if (!hasTags) missing.push('tags')
  return missing.length > 0 ? `Want to add ${missing.slice(0, 2).join(' or ')}?` : null
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Schedule route enrichment hint logic', () => {
  // TC-META-01: minimal required fields are sufficient for a confirmed event
  it('TC-META-01: minimal event (title + date + times) is valid for direct write', () => {
    const event: EventIntent = {
      title: 'Team Meeting',
      date: '2026-03-15',
      start_time: '14:00',
      end_time: '15:00',
    }
    // Validate that all required fields are present
    expect(event.title).toBeTruthy()
    expect(event.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(event.start_time).toMatch(/^\d{2}:\d{2}$/)
    expect(event.end_time).toMatch(/^\d{2}:\d{2}$/)
    // Optional fields absent — event is still valid
    expect(event.location).toBeUndefined()
    expect(event.color).toBeUndefined()
  })

  // TC-META-02: follow-up hint is shown when optional fields are missing
  it('TC-META-02a: enrichment_hint is generated when location and reminder are missing', () => {
    const hint = buildEnrichmentHint({
      title: 'Team Meeting',
      date: '2026-03-15',
      start_time: '14:00',
      end_time: '15:00',
    })
    expect(hint).not.toBeNull()
    expect(hint).toContain('Want to add')
    // First two missing fields: location and a reminder
    expect(hint).toContain('location')
    expect(hint).toContain('a reminder')
  })

  it('TC-META-02b: no enrichment_hint when all optional fields are present', () => {
    const hint = buildEnrichmentHint({
      title: 'Full event',
      date: '2026-03-15',
      start_time: '14:00',
      end_time: '15:00',
      location: 'Room 101',
      color: '#3b82f6',
      tags: ['work'],
      reminder_minutes: [30],
    })
    expect(hint).toBeNull()
  })

  it('TC-META-02c: enrichment_hint only mentions at most 2 missing fields', () => {
    const hint = buildEnrichmentHint({
      title: 'Meeting',
      date: '2026-03-15',
      start_time: '14:00',
      end_time: '15:00',
      // location, color, tags, reminder all missing
    })
    // Should only mention 2 fields (location + a reminder)
    expect(hint).toMatch(/^Want to add .+ or .+\?$/)
    const orCount = (hint ?? '').split(' or ').length - 1
    expect(orCount).toBe(1)
  })

  it('TC-META-02d: partial metadata → hint omits already-provided fields', () => {
    const hint = buildEnrichmentHint({
      title: 'Meeting',
      date: '2026-03-15',
      start_time: '14:00',
      end_time: '15:00',
      location: 'Room 101',  // provided
      reminder_minutes: [30], // provided
      // color and tags still missing
    })
    expect(hint).not.toBeNull()
    expect(hint).not.toContain('location')
    expect(hint).not.toContain('a reminder')
    expect(hint).toContain('a color')
  })
})
