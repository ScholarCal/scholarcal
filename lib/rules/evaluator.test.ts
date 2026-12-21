import { describe, expect, it, vi } from 'vitest'
import { evaluateRules } from './evaluator'

function createMock(rules: any[]) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    then: (resolve: any) => Promise.resolve({ data: rules, error: null }).then(resolve),
  }
  const supabase: any = { from: vi.fn(() => chain) }
  return supabase
}

describe('evaluateRules', () => {
  it('TC-RL-12: blocks event before not_before time', async () => {
    const supabase = createMock([{
      id: 'r1',
      rule_text: 'Never schedule before 9am',
      parsed_condition: { type: 'time_constraint', not_before: '09:00' },
      action_filter: ['create_event'],
      priority: 0,
    }])

    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      start_time: '08:00',
      end_time: '09:00',
      date: '2026-03-01',
    })

    expect(result.allowed).toBe(false)
    expect(result.violations).toHaveLength(1)
    expect(result.violations[0].reason).toContain('before')
  })

  it('TC-RL-13: allows event after not_before time', async () => {
    const supabase = createMock([{
      id: 'r1',
      rule_text: 'Never schedule before 9am',
      parsed_condition: { type: 'time_constraint', not_before: '09:00' },
      action_filter: ['create_event'],
      priority: 0,
    }])

    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      start_time: '10:00',
      end_time: '11:00',
      date: '2026-03-01',
    })

    expect(result.allowed).toBe(true)
    expect(result.violations).toHaveLength(0)
  })

  it('TC-RL-14: blocks weekend events', async () => {
    const supabase = createMock([{
      id: 'r2',
      rule_text: 'No meetings on weekends',
      parsed_condition: { type: 'day_constraint', blocked_days: [0, 6] },
      action_filter: ['create_event'],
      priority: 0,
    }])

    // 2026-03-01 is a Sunday
    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      date: '2026-03-01',
      start_time: '10:00',
      end_time: '11:00',
    })

    expect(result.allowed).toBe(false)
    expect(result.violations[0].reason).toContain('Sunday')
  })

  it('TC-RL-15: blocks events exceeding duration limit', async () => {
    const supabase = createMock([{
      id: 'r3',
      rule_text: 'Meetings max 1 hour',
      parsed_condition: { type: 'duration_limit', max_duration_minutes: 60 },
      action_filter: ['create_event'],
      priority: 0,
    }])

    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      start_time: '10:00',
      end_time: '12:00',
      date: '2026-03-02',
    })

    expect(result.allowed).toBe(false)
    expect(result.violations[0].reason).toContain('120min')
  })

  it('TC-RL-16: adds conferencing modification', async () => {
    const supabase = createMock([{
      id: 'r4',
      rule_text: 'Always add Teams to meetings',
      parsed_condition: { type: 'conferencing_default', conferencing_type: 'teams' },
      action_filter: ['create_event'],
      priority: 0,
    }])

    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      title: 'Team standup',
      start_time: '10:00',
      end_time: '10:30',
      date: '2026-03-02',
    })

    expect(result.allowed).toBe(true)
    expect(result.modifications).toHaveLength(1)
    expect(result.modifications[0].field).toBe('meeting_link')
    expect(result.modifications[0].value).toBe('teams')
  })

  it('TC-RL-17: skips rules that dont apply to this action', async () => {
    const supabase = createMock([{
      id: 'r1',
      rule_text: 'Never schedule before 9am',
      parsed_condition: { type: 'time_constraint', not_before: '09:00' },
      action_filter: ['create_event'],
      priority: 0,
    }])

    // send_email action — rule shouldn't apply
    const result = await evaluateRules(supabase, 'user-1', 'send_email', {
      start_time: '08:00',
    })

    expect(result.allowed).toBe(true)
  })

  it('TC-RL-18: allows when no rules exist', async () => {
    const supabase = createMock([])
    const result = await evaluateRules(supabase, 'user-1', 'create_event', {
      start_time: '08:00',
      date: '2026-03-01',
    })
    expect(result.allowed).toBe(true)
  })

  it('TC-RL-19: fails open on DB error', async () => {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      then: (resolve: any) => Promise.resolve({ data: null, error: { message: 'DB down' } }).then(resolve),
    }
    const supabase: any = { from: vi.fn(() => chain) }

    const result = await evaluateRules(supabase, 'user-1', 'create_event', { start_time: '08:00' })
    expect(result.allowed).toBe(true)
  })
})
