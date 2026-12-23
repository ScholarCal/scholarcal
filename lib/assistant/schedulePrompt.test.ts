import { describe, expect, it } from 'vitest'
import {
  SCHEDULE_CURRENT_CONTEXT_HEADER,
  SCHEDULE_PROMPT_IDENTITY,
  SCHEDULE_STATIC_INSTRUCTIONS,
  buildScheduleCurrentContext,
  buildScheduleSystemPrompt,
  buildScheduleUserBlocks,
} from './schedulePrompt'

// PERF-013: the scheduling prompt is ordered static → per-user → per-request so
// OpenAI prompt caching can reuse the long shared prefix.
describe('buildScheduleSystemPrompt ordering (PERF-013)', () => {
  const base = {
    userRules: ['No meetings before 10am'],
    timezone: 'America/New_York',
    stableSuffix: '\n\nMCP TOOLS: calendar.list',
  }

  it('puts identity, static instructions, user blocks, stable suffix, date, then dynamic context in that order', () => {
    const prompt = buildScheduleSystemPrompt({
      ...base,
      today: '2026-11-19',
      localNow: '2026-11-19 14:05',
      dynamicSuffix: '\n\nper-request-context-marker',
    })
    const order = [
      prompt.indexOf(SCHEDULE_PROMPT_IDENTITY),
      prompt.indexOf('YOUR OUTPUT MUST ALWAYS BE A SINGLE VALID JSON OBJECT'),
      prompt.indexOf('━━━ SCHEDULING PREFERENCES (HOW TO SPACE THINGS)'),
      prompt.indexOf('USER RULES (MUST FOLLOW)'),
      prompt.indexOf('MCP TOOLS: calendar.list'),
      prompt.indexOf(SCHEDULE_CURRENT_CONTEXT_HEADER),
      prompt.indexOf("Today's date is 2026-11-19"),
      prompt.indexOf('per-request-context-marker'),
    ]
    expect(order[0]).toBe(0)
    for (const position of order) expect(position).toBeGreaterThanOrEqual(0)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('keeps everything before the date section byte-identical across requests', () => {
    const first = buildScheduleSystemPrompt({ ...base, today: '2026-11-19', localNow: '09:00', dynamicSuffix: '\n\nwindows A' })
    const second = buildScheduleSystemPrompt({ ...base, today: '2026-11-20', localNow: '17:42', dynamicSuffix: '\n\nwindows B' })
    const cut = first.indexOf(SCHEDULE_CURRENT_CONTEXT_HEADER)
    expect(cut).toBeGreaterThan(0)
    expect(second.slice(0, cut)).toBe(first.slice(0, cut))
    expect(second.indexOf(SCHEDULE_CURRENT_CONTEXT_HEADER)).toBe(cut)
  })

  it('has no per-request value inside the static instructions', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).not.toContain("Today's date is")
    expect(SCHEDULE_STATIC_INSTRUCTIONS).not.toContain('The current local time is')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).not.toContain('${')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('Resolve relative dates using today\'s date from CURRENT DATE AND TIME')
  })

  it('keeps the shared static prefix above the 1,024-token caching floor', () => {
    // ~4 characters per token for English prompt text; a conservative bound.
    const prefix = `${SCHEDULE_PROMPT_IDENTITY}\n\n${SCHEDULE_STATIC_INSTRUCTIONS}`
    expect(prefix.length / 4).toBeGreaterThan(1024)
  })

  it('keeps the original date, timezone and preference wording', () => {
    const context = buildScheduleCurrentContext('2026-11-19', '2:05 PM', 'America/New_York')
    expect(context).toContain("Today's date is 2026-11-19. The current local time is 2:05 PM. The user's timezone is America/New_York.")
    expect(context).toContain('All times you output must be in the user\'s local timezone (America/New_York).')
    expect(buildScheduleCurrentContext('2026-11-19', '2:05 PM')).toContain("The user's timezone is UTC.")
    const blocks = buildScheduleUserBlocks([], undefined)
    expect(blocks).toContain('SCHEDULING PREFERENCES (HOW TO SPACE THINGS)')
    expect(blocks).not.toContain('USER RULES')
  })
})

// AST-008 / AST-009: the voice and the "offer times, don't ask" rule live in the
// static prefix, so they reach every request and stay cacheable.
describe('assistant personality and time options (AST-008, AST-009)', () => {
  it('introduces itself as a friendly conversational agent', () => {
    expect(SCHEDULE_PROMPT_IDENTITY).toContain('a friendly conversational scheduling agent')
  })

  it('gives the assistant a bubbly but cool voice and bans the form-rejection lines', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('bubbly, but cool about it')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('Never say "I need more information"')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).not.toContain('What would you like to schedule?')
  })

  it('tells the model to offer free times as time_options, never an open "what time?"', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('"time_options"')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('NEVER ASK AN OPEN "what time?"')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('"tonight" or "night" means 21:00 through 03:00 the next day')
  })

  it('says other people\'s shared-calendar events are not the user\'s commitments (AST-010)', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain("OTHER PEOPLE'S EVENTS ARE NOT THE USER'S COMMITMENTS")
  })
})

// EVT-016 / AST-021: "every year" repeats with no end and is never met with "how many years?".
describe('yearly recurrence instructions (AST-021)', () => {
  it('tells the model to use an unbounded yearly rule and not to ask for a number of years', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('recurrence_rule "FREQ=YEARLY" with NO COUNT and NO UNTIL')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('NEVER ask how many years')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('"FREQ=YEARLY;COUNT=3"')
  })
})

// AST-013 / AST-014: how the model reads the dated event list, and that a
// question mixed with a scheduling request is not answered in plain text.
describe('calendar questions (AST-013, AST-014)', () => {
  it('tells the model to answer calendar questions from the dated event list', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('is an ANSWER taken from YOUR RELEVANT EVENTS, where every event sits under its date')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('DAYS AND PERIODS THE USER NAMED')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('Never ask the user to share or paste their calendar')
  })

  it('tells the model a question plus a scheduling request is a scheduling action, not plain text', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('When one message both asks a question and asks you to schedule something, do not answer in plain text.')
  })

  it('AST-076: study questions are answers, with no time suggested', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('A general knowledge or study question')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('Omit "timing", and do not ask for or suggest a time.')
  })

  it('TC-AST-020-17: has one static CONFLICT OVERRIDES rule: the model reports an owner-approved overlap with their exact words', () => {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('"override_conflicts": <optional: true only as described under CONFLICT OVERRIDES>')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('- CONFLICT OVERRIDES: set "override_conflicts": true, with the user\'s own words copied exactly into "override_reason"')
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain('Never set it on your own judgement')
    expect(SCHEDULE_STATIC_INSTRUCTIONS.match(/CONFLICT OVERRIDES:/g)).toHaveLength(1)
  })
})
