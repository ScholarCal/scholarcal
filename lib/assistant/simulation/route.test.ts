import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as canonical } from '@/app/api/assistant/schedule/route'
import { POST } from '@/app/api/assistant/simulation/route'
import { rowQuery } from '../testing/rowQuery'
import plans from './lockedPlans.json'
import { scenarios, failures, cleanup } from './scenarios'

const fixture = vi.hoisted(() => ({
  calendar: '11111111-1111-4111-8111-111111111111',
  over: false, create: vi.fn(), write: vi.fn(), rows: [] as Record<string, unknown>[],
}))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => ({
    user: { id: 'owner' }, authMode: 'api_key',
    supabase: { from: (table: string) => {
      if (table === 'user_events') return rowQuery(fixture.rows)
      const data = table === 'user_settings' ? { schedule_over_clashes: fixture.over }
        : table === 'workflow_steps' ? fixture.create.mock.calls.at(-1)?.[3] ?? [] : []
      const query: any = new Proxy({}, { get: (_, key) => key === 'then'
        ? Promise.resolve({ data, error: null }).then.bind(Promise.resolve({ data, error: null }))
        : () => query })
      return query
    } },
  }),
}))
vi.mock('@/lib/sharedCalendars/destination', () => ({
  PERSONAL_CALENDAR_ID: "personal",
  resolveWritableCalendarDestination: async () => ({ ok: true, destination: {
    kind: 'shared', id: fixture.calendar, sharedCalendarId: fixture.calendar, name: 'Sandbox', role: 'owner',
  } }),
}))
vi.mock('@/lib/sharedCalendars/access', () => ({ listAccessibleSharedCalendars: async () => [] }))
vi.mock('@/lib/credits/live', () => ({ CreditError: class extends Error {}, reserveCredits: async () => ({ settle: vi.fn(), release: vi.fn() }) }))
vi.mock('@/lib/scheduling/liveAvailability', async importOriginal => ({
  ...await importOriginal<object>(), checkLiveAvailability: async () => ({ verified: true, providers: [], conflicts: [] }),
}))
vi.mock('@/lib/workflows/orchestrator', () => ({ createWorkflow: fixture.create, runWorkflow: fixture.write }))

const event = { title: 'Standup', date: '2032-01-07', start_time: '10:15', end_time: '10:45' }
async function ask(message: string, intent: unknown, timing?: unknown, previous?: string) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ choices: [{ message: {
    content: JSON.stringify({ assistant_message: 'Here is the plan', intent, timing }),
  } }] })))
  if (previous) {
    return (await canonical(new Request('http://localhost/api/assistant/schedule', {
      method: 'POST', headers: { Authorization: 'Bearer sc-test' },
      body: JSON.stringify({ message, history: [{ role: 'assistant', content: previous }] }),
    }))).json()
  }
  const response = await POST(new Request('http://localhost/api/assistant/simulation', {
    method: 'POST', headers: { Authorization: 'Bearer sc-test' },
    body: JSON.stringify({ message, calendar: fixture.calendar, run: crypto.randomUUID() }),
  }))
  return response.json()
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ASSISTANT_SIMULATION_CALENDAR', fixture.calendar)
  vi.stubEnv('OPENAI_API_KEY', 'offline')
  fixture.over = false
  fixture.rows = []
  fixture.create.mockResolvedValue('workflow')
  fixture.write.mockResolvedValue({ status: 'completed', steps: [] })
})

describe('AST-045..049', () => {
  it('covers both audiences and rejects a partial cleanup', async () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(40)
    expect(new Set(scenarios.map(s => s.audience)).size).toBe(2)
    const remove = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(undefined)
    expect(await cleanup(['a','b'], remove, async () => ['a'])).toEqual(['a'])
    expect(remove).toHaveBeenCalledTimes(2)
  })
  it.each(scenarios.filter(s => [15, 17, 20].includes(s.count)))('AST-058/063/064 $id', async scenario => {
    const plan = plans[scenarios.filter(s => [15, 17, 20].includes(s.count)).indexOf(scenario)]
    const steps = plan.map(params => ({ action: 'create_event', params }))
    if (scenario.count === 17 && scenario.kind === 'loose') {
      fixture.rows = [{ user_id: 'owner', status: 'confirmed', title: 'Busy', start_time: '2032-01-14T09:00:00Z', end_time: '2032-01-14T12:00:00Z' }]
    }
    fixture.write.mockResolvedValue({ status: 'completed', steps })
    const reply = await ask(scenario.message, { action: 'workflow', steps }, { kind: scenario.kind === 'loose' ? 'loose' : 'explicit' })
    const planned = fixture.create.mock.calls[0][3]
    expect(planned).toHaveLength(scenario.count)
    expect(planned.map((s: any) => s.params.title)).toEqual(plan.map(p => p.title))
    if (fixture.rows.length) {
      expect(reply.assistant_message).toContain('Moved Writing')
      expect(planned[6].params).toMatchObject({ start_time: '12:15', end_time: '14:15' })
    } else expect(planned.map((s: any) => s.params)).toMatchObject(plan)
    expect(failures(scenario, reply)).toEqual([])
  })
  function sessions(count: number) {
    const perDay = count === 30 ? 6 : 10
    return Array.from({ length: count }, (_, i) => {
      const hour = String(9 + i % perDay).padStart(2, '0')
      return { title: `Session ${i % perDay + 1}`, date: `2032-01-${12 + Math.floor(i / perDay)}`,
        start_time: hour + ':00', end_time: hour + ':30' }
    })
  }
  it.each([30, 50])('AST-065 preserves all %i sessions', async count => {
    const scenario = scenarios.find(s => s.count === count)!
    const steps = sessions(count).map(params => ({ action: 'create_event', params }))
    fixture.write.mockResolvedValue({ status: 'completed', steps })
    const reply = await ask(scenario.message, { action: 'workflow', steps }, { kind: 'explicit' })
    expect(failures(scenario, reply)).toEqual([])
    expect(fixture.create.mock.calls[0][3]).toMatchObject(steps)
  })
  it.each([
    ['workflow', 51], ['workflow', 60], ['ask_clarification', 51], ['ask_clarification', 60],
  ] as const)('AST-065 offers to split oversized %s with %i items', async (action, count) => {
    const events = sessions(count)
    const reply = await ask(`Fit ${count} sessions next week`, action === 'workflow'
      ? { action, steps: events.map(params => ({ action: 'create_event', params })) }
      : { action, partial_event: count === 60 ? event : undefined, preferred_events: events.map(e => ({ ...e, flexible: true })) }, { kind: 'loose' })
    expect(reply).toMatchObject({ code: 'EVENT_BATCH_LIMIT', requested: count, limit: 50 })
    expect(reply.assistant_message).toContain(`That's ${count} items`)
    expect(reply.assistant_message).toMatch(/50.*split/i)
    expect(fixture.write).not.toHaveBeenCalled()
    expect(fixture.create).not.toHaveBeenCalled()
  })
  // Final two recordings preserve observed intervals and item order with synthetic dates and labels.
  it('AST-063 catches the tenth item overlapping the ninth in an 18-item week', async () => {
    const steps = plans[5].map(params => ({ action: 'create_event', params }))
    const reply = await ask('Add the week including Wednesday 9:00 and 9:10', { action: 'workflow', steps }, { kind: 'explicit' })
    expect(reply.steps).toHaveLength(18)
    expect(reply.clashes[0].description).toContain('Block 9')
    expect(reply.clashes[0].description).toContain('Block 10')
    expect(fixture.write).not.toHaveBeenCalled()
  })
  it('AST-063 keeps the 13-item itinerary and its range', async () => {
    const steps = plans[6].map(params => ({ action: 'create_event', params }))
    const reply = await ask('Plan the winter break and activities', { action: 'workflow', steps }, { kind: 'loose' })
    expect(reply.steps).toHaveLength(13)
    expect(reply.assistant_message).toContain('2032-02-11')
  })
  it.each(scenarios.filter(s => s.count < 15 && s.kind !== 'range'))('$id', async scenario => {
    const clarify = scenario.kind === 'none' || scenario.kind === 'ambiguous' || scenario.kind === 'duration'
    const reply = await ask(scenario.message, clarify
      ? { action: 'ask_clarification', missing_fields: ['start_time'] }
      : { action: 'workflow', steps: Array.from({ length: scenario.count }, (_, i) => ({
        action: 'create_event', params: { ...event, title: 'Item ' + i, shared_calendar_id: 'wrong' },
      })) })
    expect(reply.stage).toBeDefined()
    if (clarify || reply.stage === 'clarification') {
      expect(reply.stage).toBe('clarification')
      expect(fixture.write).not.toHaveBeenCalled()
    } else {
      expect(fixture.create).toHaveBeenCalled()
      for (const step of fixture.create.mock.calls[0][3]) expect(step.params.shared_calendar_id).toBe(fixture.calendar)
    }
  })
  it('prioritizes one available time over contact information', async () => {
    const result = await ask('set up a meeting with my team', { action: 'ask_clarification', missing_fields: ['email'] }, { kind: 'missing' })
    expect(result.time_options).toHaveLength(1)
    expect(result.assistant_message).toContain(result.time_options[0].label)
    expect(fixture.write).not.toHaveBeenCalled()
  })
  it('offers a loose time directly instead of asking which one', async () => {
    const date = new Date(Date.now() + 86400000).toISOString().slice(0,10)
    const result = await ask('gym tmrw evening', { action: 'ask_clarification', missing_fields: ['start_time'],
      partial_event: { title: 'Gym', date }, time_options: [{ date, start_time: '18:00' }] }, { kind: 'loose' })
    expect(result.stage).toBe('batch_proposal')
    expect(result.assistant_message).toContain('6:00 PM')
    expect(fixture.write).not.toHaveBeenCalled()
  })
  it('blocks an unconfirmed past start even if the model calls it explicit', async () => {
    const result = await ask('1 hour review yesterday at 3pm', { action: 'workflow', steps: [
      { action: 'create_event', params: { ...event, date: '1998-01-01' } },
    ] }, { kind: 'explicit' })
    expect(result.code).toBe('PAST_TIME_CONFIRMATION')
    expect(fixture.create).not.toHaveBeenCalled()
  })
  it('accepts a quoted confirmation only for the unchanged past request', async () => {
    const intent = { action: 'workflow', steps: [{ action: 'create_event', params: { ...event, date: '1998-01-01' } }] }
    const prior = await ask('Add the old standup', intent)
    const refused = await ask('yes', intent, { kind: 'past', confirmation: 'different' }, prior.assistant_message)
    expect(refused.code).toBe('PAST_TIME_CONFIRMATION')
    expect(fixture.write).not.toHaveBeenCalled()
    const accepted = await ask('yes', intent, { kind: 'past', confirmation: 'yes' }, prior.assistant_message)
    expect(accepted.stage).toBe('workflow')
    expect(fixture.write).toHaveBeenCalledOnce()
  })
  it('rejects an unsafe workflow before dispatch', async () => {
    expect((await ask('Schedule launch', { action: 'workflow', steps: [{ action: 'send_email', params: {} }] })).code).toBe('SIMULATION_ACTION')
    expect(fixture.create).not.toHaveBeenCalled()
  })
  it('names an existing shared clash before an explicit write', async () => {
    fixture.rows = [{ shared_calendar_id: fixture.calendar, user_id: 'other', status: 'confirmed', id: 'busy', title: 'Design Review', start_time: '2032-01-07T10:00:00Z', end_time: '2032-01-07T11:00:00Z' }]
    const reply = await ask('Standup Jan 7 2032 at 10:15am', { action: 'workflow', steps: [{ action: 'create_event', params: event }] })
    expect(failures(scenarios.find(s => s.kind === 'conflict')!, reply)).toEqual([])
    expect(fixture.write).not.toHaveBeenCalled()
  })
})

it('includes early mornings and retains earlier saved starts and buffers', async () => {
  const { searchHours, readTiming } = await import('../timeSelection')
  const prefs = { dayStartHour: 9, dayEndHour: 21, bufferMinutes: 17, maxDailyScheduledHours: 8 }
  expect(searchHours(prefs)).toMatchObject({ dayStartHour: 6, bufferMinutes: 17 })
  expect(searchHours({ ...prefs, dayStartHour: 5 }).dayStartHour).toBe(5)
  expect(readTiming({ kind: 'unknown' })).toBeUndefined()
  expect(readTiming({ kind: 'missing', duration_minutes: -1 })).toBeUndefined()
})

const pair = { action: 'workflow', steps: ['Review','Lab','Demo'].map(title => ({
  action: 'create_event', params: { ...event, title },
})) }
it('AST-055/056 offers distinct alternatives for both collisions', async () => {
  const reply = await ask('Add all three at 10:15am', pair)
  expect(reply.clashes).toHaveLength(2)
  expect(new Set(reply.clashes.map((c: any) => c.slot.start_time)).size).toBe(2)
})
it('AST-055 ignores model-supplied forced times and consent', async () => {
  const steps = pair.steps.map(step => ({ ...step, params: { ...step.params, force: true,
    conflict_override: { approved: true }, override_start_iso: '2035-01-01T12:00:00Z' } }))
  const reply = await ask('Add three events at 10:15am', { action: 'workflow', steps })
  expect(reply.clashes).toHaveLength(2)
  for (const step of reply.steps) {
    expect(step.params.force).toBeUndefined()
    expect(step.params.conflict_override).toBeUndefined()
    expect(step.params.override_start_iso).toBeUndefined()
  }
})
it('AST-057 bypasses clashes only for opted-in owners', async () => {
  fixture.over = true
  expect((await ask('Add all three at 10:15am', pair)).stage).toBe('workflow')
  expect(fixture.create.mock.calls[0][3][1].params.force).toBe(true)
})
it('AST-059 moves flexible overlaps and explains the changes', async () => {
  const reply = await ask('Fit three sessions next week', pair, { kind: 'loose' })
  expect(reply.stage).toBe('batch_proposal')
  expect(reply.assistant_message).toContain('Moved Lab')
})
it('AST-060 carries a cross-year block through a mixed plan', async () => {
  const params = { title: 'Break', date: '2031-12-21', end_date: '2032-01-20', all_day: true }
  const reply = await ask('Break across New Year and a review', { action: 'workflow', steps: [
    { action: 'create_event', params }, pair.steps[0],
  ] })
  expect(reply.assistant_message).toContain('2032-01-20')
  expect(fixture.create.mock.calls[0][3][0].params).toMatchObject(params)
})
it('AST-058/065 covers all eight large requests', () => {
  expect(scenarios.filter(s => s.count >= 15).map(s => s.count).sort((a, b) => a - b))
    .toEqual([15, 16, 17, 17, 20, 20, 30, 50])
})

it('AST-059 fits every candidate from a crowded clarification without losing the fixed time', async () => {
  const reply = await ask('Fit both activities next week', {
    action: 'ask_clarification', missing_fields: ['start_time'],
    preferred_events: [{ ...event, title: 'Reading', flexible: true }, { ...event, flexible: false }],
  }, { kind: 'loose' })
  expect(reply.stage).toBe('batch_proposal')
  expect(reply.steps).toHaveLength(2)
  expect(reply.steps[1].params.start_time).toBe('10:15')
  expect(reply.assistant_message).toContain('Moved Reading')
  expect(fixture.write).not.toHaveBeenCalled()
})

it('AST-058 requires the model to split lists, preserve ranges and return crowded candidates', async () => {
  const { SCHEDULE_STATIC_INSTRUCTIONS } = await import('../schedulePrompt')
  for (const instruction of ['split independent requests', 'inclusive end_date', 'preferred_events', 'flexible:false']) {
    expect(SCHEDULE_STATIC_INSTRUCTIONS).toContain(instruction)
  }
})

it('AST-061 reveals one result at a time and stops when unmounted', async () => {
  const { revealSteps } = await import('../workflowReceipt')
  vi.useFakeTimers()
  try {
    const show = vi.fn()
    const cancel = revealSteps(3, show)
    expect(show.mock.calls).toEqual([[1]])
    vi.advanceTimersByTime(220)
    expect(show.mock.calls).toEqual([[1],[2]])
    cancel?.()
    vi.advanceTimersByTime(1000)
    expect(show).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})

it('AST-061/062 preserves failed receipts without tool output or credentials', async () => {
  const { workflowReceipt } = await import('../workflowReceipt')
  const steps = ['completed','failed','skipped'].map((status, step_order) => ({
    status, step_order, id: String(step_order), action: 'create_event', params: { ...event, secret: 'private' }, result: { token: 'private' },
  }))
  const saved = workflowReceipt({ workflowId: 'id', status: 'failed', steps })
  expect(saved?.steps.map(step => step.status)).toEqual(['completed','failed','skipped'])
  expect(JSON.stringify(saved)).not.toContain('private')
  expect(workflowReceipt(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  expect(workflowReceipt({ steps: [null] })).toBeUndefined()
})

describe('production incident replay', () => {
  const heap = 'A heap is a tree-shaped data structure. A priority queue is the behavior it is often used to build.'
  it.each(['missing', 'loose'])('AST-076 answers a study question even when the model adds %s timing', async kind => {
    const reply = await ask("what's the difference between a heap and a priority queue",
      { action: 'answer', text: heap, sources: [] }, { kind }, 'Hi!')
    expect(reply.stage).toBe('answer')
    expect(reply.assistant_message).not.toMatch(/what (?:day and )?time|I suggest/i)
    expect(reply.time_options).toBeUndefined()
    expect(fixture.create).not.toHaveBeenCalled()
  })
  it('AST-076 keeps an email draft', async () => {
    const reply = await ask('Draft an email to my professor about the exam',
      { action: 'draft_email', to: 'prof@example.edu', subject: 'Exam', body: 'Hello' }, { kind: 'missing' }, 'Hi!')
    expect(reply.stage).toBe('email_draft')
  })
  it('AST-076 greets back without asking for a time', async () => {
    const reply = await ask('hey', { action: 'greet' }, { kind: 'missing' }, 'Hi!')
    expect(reply.assistant_message).toBe('Here is the plan')
    expect(reply.time_options).toBeUndefined()
  })
  it('AST-076 still asks for the time of an event that has none', async () => {
    const reply = await ask('Add standup tomorrow', { action: 'ask_clarification', missing_fields: ['start_time'] }, { kind: 'missing' }, 'Hi!')
    expect(reply.assistant_message).toMatch(/What (?:day and )?time/)
  })
  it('AST-8833 never suggests a morning slot for a night conversation', async () => {
    const reply = await ask('I just added Aaliyah and wanna schedule some time to talk to her in the nights.', {
      action: 'ask_clarification', missing_fields: ['start_time'], time_options: [{ date: '2032-01-07', start_time: '11:30' }],
    }, { kind: 'missing', day_part: 'night' })
    expect(reply.assistant_message).toContain('night')
    expect(reply.time_options).toEqual([])
  })
  it('AST-069 names only the destination clash for another member', async () => {
    const busy = { ...event, user_id: 'member', shared_calendar_id: fixture.calendar, status: 'confirmed',
      start_time: '2032-01-07T10:00:00Z', end_time: '2032-01-07T11:00:00Z' }
    fixture.rows = [
      { ...busy, id: 'x', title: 'Wrong calendar', shared_calendar_id: 'unrelated' },
      { ...busy, id: 'y', title: 'Canceled call', status: 'canceled' },
      { ...busy, id: 'z', title: 'Design Review' },
    ]
    const reply = await ask('Standup Jan 7 2032 at 10:15am', { action: 'workflow', steps: [{ action: 'create_event', params: event }] }, { kind: 'explicit' })
    expect(reply.assistant_message).toContain('Design Review')
    expect(JSON.stringify(reply)).not.toMatch(/Wrong calendar|Canceled call/)
    expect(fixture.write).not.toHaveBeenCalled()
  })
  it.each([['evening', '17:00', '17:30'], ['morning', '06:00', '06:30']])('AST-070 picks the first free %s option', async (period, first, second) => {
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const reply = await ask('gym tmrw ' + period, {
      action: 'ask_clarification', missing_fields: ['start_time'], partial_event: { title: 'Gym', date },
      time_options: [first, second].map(start_time => ({ date, start_time })),
    }, { kind: 'loose', duration_minutes: 30 })
    expect(reply.stage).toBe('batch_proposal')
    expect(reply.steps[0].params).toMatchObject({ title: 'Gym', date, start_time: first, end_time: second })
    expect(fixture.write).not.toHaveBeenCalled()
  })
  it('AST-071 prevents a mixed workflow from writing even the future step', async () => {
    const reply = await ask('Plan standup and archive day', { action: 'workflow', steps: [
      { action: 'create_event', params: event },
      { action: 'create_event', params: { title: 'Archive', date: '2001-09-01', all_day: true } },
    ] }, { kind: 'explicit' })
    expect(reply.code).toBe('PAST_TIME_CONFIRMATION')
    expect(reply.assistant_message).toContain('Archive')
    expect(fixture.create).not.toHaveBeenCalled()
  })
  it('AST-072 keeps one inclusive trip block in the proposed steps and receipt', async () => {
    const params = { title: 'Trip', date: '2031-12-21', end_date: '2032-01-20', all_day: true }
    const scenario = scenarios.find(s => s.kind === 'range')!
    const reply = await ask(scenario.message, { action: 'workflow',
      steps: [{ action: 'create_event', params }] }, { kind: 'loose' })
    expect(reply.assistant_message).toContain(params.end_date)
    expect(failures(scenario, reply)).toEqual([])
    expect(failures(scenario, { ...reply, steps: [{ action: 'create_event', params: { ...params, end_date: undefined } }] })).toContain('trip range')
    expect(fixture.create.mock.calls[0][3]).toMatchObject([{ action: 'create_event', params }])
  })
  it('AST-073 preserves all sixteen candidates when the model asks instead of placing them', async () => {
    // Reuse the locked weekly intervals and force a real collision.
    fixture.rows = [{ user_id: 'owner', status: 'confirmed', title: 'Busy',
      start_time: '2032-01-14T09:00:00Z', end_time: '2032-01-14T12:00:00Z' }]
    const preferred_events = plans[1].slice(0, 16).map(p => ({ ...p, flexible: true }))
    const scenario = scenarios.find(s => s.count === 16)!
    const reply = await ask(scenario.message, {
      action: 'ask_clarification', missing_fields: ['start_time'], preferred_events,
    }, { kind: 'loose' })
    expect(reply.stage).toBe('batch_proposal')
    expect(failures(scenario, reply)).toEqual([])
    expect(failures(scenario, { ...reply, steps: reply.steps.slice(1) })).toContain('item count')
    expect(reply.steps.map((step: any) => step.params.title)).toEqual(preferred_events.map(p => p.title))
    expect(reply.steps[6].params.start_time).toBe('12:15')
    expect(fixture.write).not.toHaveBeenCalled()
  })
})
