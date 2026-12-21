import { describe, expect, it } from 'vitest'
import { parseRule, deriveActionFilter } from './parser'

describe('parseRule', () => {
  it('TC-RL-01: parses "never schedule before 9am"', () => {
    const result = parseRule('Never schedule before 9am')
    expect(result.type).toBe('time_constraint')
    expect(result.not_before).toBe('09:00')
  })

  it('TC-RL-02: parses "no meetings after 6pm"', () => {
    const result = parseRule('No meetings after 6pm')
    expect(result.type).toBe('time_constraint')
    expect(result.not_after).toBe('18:00')
  })

  it('TC-RL-03: parses "no meetings on weekends"', () => {
    const result = parseRule('No meetings on weekends')
    expect(result.type).toBe('day_constraint')
    expect(result.blocked_days).toContain(0) // Sunday
    expect(result.blocked_days).toContain(6) // Saturday
  })

  it('TC-RL-04: parses "15 min buffer between meetings"', () => {
    const result = parseRule('15 min buffer between meetings')
    expect(result.type).toBe('buffer_time')
    expect(result.buffer_minutes).toBe(15)
  })

  it('TC-RL-05: parses "always add Teams to work meetings"', () => {
    const result = parseRule('Always add Teams to work meetings')
    expect(result.type).toBe('conferencing_default')
    expect(result.conferencing_type).toBe('teams')
    expect(result.conferencing_keyword).toBe('work')
  })

  it('TC-RL-06: parses "meetings max 2 hours"', () => {
    const result = parseRule('Meetings max 2 hours')
    expect(result.type).toBe('duration_limit')
    expect(result.max_duration_minutes).toBe(120)
  })

  it('TC-RL-07: falls back to custom for unrecognized', () => {
    const result = parseRule('Only accept meetings from VIP contacts')
    expect(result.type).toBe('custom')
    expect(result.raw).toBe('Only accept meetings from VIP contacts')
  })

  it('TC-RL-08: parses 24-hour time "not before 08:30"', () => {
    const result = parseRule("Don't schedule before 8:30")
    expect(result.type).toBe('time_constraint')
    expect(result.not_before).toBe('08:30')
  })
})

describe('deriveActionFilter', () => {
  it('TC-RL-09: time constraint applies to create/update', () => {
    const filter = deriveActionFilter({ type: 'time_constraint', not_before: '09:00' })
    expect(filter).toContain('create_event')
    expect(filter).toContain('update_event')
  })

  it('TC-RL-10: conferencing default applies to create/add_conferencing', () => {
    const filter = deriveActionFilter({ type: 'conferencing_default', conferencing_type: 'teams' })
    expect(filter).toContain('create_event')
    expect(filter).toContain('add_conferencing')
  })

  it('TC-RL-11: custom returns null (applies to all)', () => {
    const filter = deriveActionFilter({ type: 'custom', raw: 'some rule' })
    expect(filter).toBeNull()
  })
})
