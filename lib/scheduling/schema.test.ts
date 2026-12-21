import { describe, expect, it } from 'vitest'
import {
  scheduleIntentSchema,
  studyBlocksIntentSchema,
  studyPlanIntentSchema,
  draftEmailIntentSchema,
  negotiateIntentSchema,
  webLookupIntentSchema,
  workflowIntentSchema,
  MAX_WORKFLOW_STEPS,
} from './schema'

function makeCreateEventStep(index: number) {
  return {
    action: 'create_event' as const,
    params: { title: `Item ${index}`, date: '2026-07-22', start_time: '09:00', end_time: '10:00' },
  }
}

describe('schema.ts', () => {
  it('TC-SC-01: Valid input parses successfully', () => {
    const schedule = scheduleIntentSchema.parse({
      action: 'create',
      event: {
        title: 'Call',
        date: '2026-03-02',
        start_time: '09:00',
        end_time: '10:00',
      },
    })
    expect(schedule.action).toBe('create')
    if (schedule.action === 'create') expect(schedule.event.shared_calendar_id).toBeNull()

    const study = studyPlanIntentSchema.parse({
      action: 'study_plan',
      subject: 'Math',
      due_date_iso: '2026-03-06',
      estimated_hours: 3,
    })
    expect(study.action).toBe('study_plan')

    const studyBlocks = studyBlocksIntentSchema.parse({
      action: 'study_blocks',
      block_count: 2,
      subjects: ['Math homework', 'Computer logic design lab'],
      duration_minutes: 60,
      time_window: 'later_today',
    })
    expect(studyBlocks.action).toBe('study_blocks')

    const draft = draftEmailIntentSchema.parse({
      action: 'draft_email',
      subject: 'Hello',
      body: 'Draft body',
    })
    expect(draft.action).toBe('draft_email')

    const negotiate = negotiateIntentSchema.parse({
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: 30,
      preferred_dates: ['2026-03-18'],
      preferred_time_of_day: 'afternoon',
    })
    expect(negotiate.action).toBe('negotiate_meeting')
  })

  it('TC-SC-01B: accepts an explicit ScholarCal shared calendar destination', () => {
    const schedule = scheduleIntentSchema.parse({
      action: 'create',
      event: {
        title: 'Shared meeting',
        date: '2026-03-02',
        start_time: '09:00',
        end_time: '10:00',
        shared_calendar_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
    })
    expect(schedule.action).toBe('create')
    if (schedule.action === 'create') {
      expect(schedule.event.shared_calendar_id).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    }
  })

  it('TC-SC-02: Missing required field fails parse', () => {
    const scheduleResult = scheduleIntentSchema.safeParse({
      action: 'create',
      event: { date: '2026-03-02', start_time: '09:00', end_time: '10:00' },
    })
    expect(scheduleResult.success).toBe(false)

    const studyResult = studyPlanIntentSchema.safeParse({
      action: 'study_plan',
      due_date_iso: '2026-03-06',
      estimated_hours: 2,
    })
    expect(studyResult.success).toBe(false)

    const studyBlocksResult = studyBlocksIntentSchema.safeParse({
      action: 'study_blocks',
      block_count: 2,
      duration_minutes: 60,
      time_window: 'later_today',
    })
    expect(studyBlocksResult.success).toBe(false)

    const draftResult = draftEmailIntentSchema.safeParse({
      action: 'draft_email',
      body: 'Body only',
    })
    expect(draftResult.success).toBe(false)

    const negotiateResult = negotiateIntentSchema.safeParse({
      action: 'negotiate_meeting',
      title: 'Project sync',
    })
    expect(negotiateResult.success).toBe(false)
  })

  it('TC-SC-03: Wrong type on field fails parse', () => {
    const scheduleResult = scheduleIntentSchema.safeParse({
      action: 'create',
      event: {
        title: 42,
        date: '2026-03-02',
        start_time: '09:00',
        end_time: '10:00',
      },
    })
    expect(scheduleResult.success).toBe(false)

    const studyResult = studyPlanIntentSchema.safeParse({
      action: 'study_plan',
      subject: 'History',
      due_date_iso: '2026-03-06',
      estimated_hours: '3',
    })
    expect(studyResult.success).toBe(false)

    const studyBlocksResult = studyBlocksIntentSchema.safeParse({
      action: 'study_blocks',
      block_count: '2',
      subjects: ['History review'],
      duration_minutes: 45,
      time_window: 'later_today',
    })
    expect(studyBlocksResult.success).toBe(false)

    const draftResult = draftEmailIntentSchema.safeParse({
      action: 'draft_email',
      subject: 'Hello',
      body: 12,
    })
    expect(draftResult.success).toBe(false)

    const negotiateResult = negotiateIntentSchema.safeParse({
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: '30',
    })
    expect(negotiateResult.success).toBe(false)
  })

  it('TC-SC-04: Extra fields are stripped (not passed through)', () => {
    const schedule = scheduleIntentSchema.parse({
      action: 'create',
      event: {
        title: 'Call',
        date: '2026-03-02',
        start_time: '09:00',
        end_time: '10:00',
        extra: 'nope',
      },
      extraRoot: 'nope',
    })
    expect((schedule as { extraRoot?: string }).extraRoot).toBeUndefined()
    expect((schedule.event as { extra?: string }).extra).toBeUndefined()

    const study = studyPlanIntentSchema.parse({
      action: 'study_plan',
      subject: 'Math',
      due_date_iso: '2026-03-06',
      estimated_hours: 3,
      extraRoot: 'nope',
    })
    expect((study as { extraRoot?: string }).extraRoot).toBeUndefined()

    const studyBlocks = studyBlocksIntentSchema.parse({
      action: 'study_blocks',
      block_count: 2,
      subjects: ['Math homework'],
      duration_minutes: null,
      time_window: 'later_today',
      extraRoot: 'nope',
    })
    expect((studyBlocks as { extraRoot?: string }).extraRoot).toBeUndefined()

    const draft = draftEmailIntentSchema.parse({
      action: 'draft_email',
      subject: 'Hello',
      body: 'Body',
      extraRoot: 'nope',
    })
    expect((draft as { extraRoot?: string }).extraRoot).toBeUndefined()

    const negotiate = negotiateIntentSchema.parse({
      action: 'negotiate_meeting',
      with: 'bob@example.com',
      title: 'Project sync',
      duration_minutes: null,
      preferred_dates: ['2026-03-18'],
      preferred_time_of_day: 'morning',
      extraRoot: 'nope',
    })
    expect((negotiate as { extraRoot?: string }).extraRoot).toBeUndefined()
  })

  it('TC-SC-05: action discriminator routes to correct schema', () => {
    const scheduleResult = scheduleIntentSchema.safeParse({
      action: 'study_plan',
      event: {
        title: 'Call',
        date: '2026-03-02',
        start_time: '09:00',
        end_time: '10:00',
      },
    })
    expect(scheduleResult.success).toBe(false)

    const studyResult = studyPlanIntentSchema.safeParse({
      action: 'create',
      subject: 'Math',
      due_date_iso: '2026-03-06',
      estimated_hours: 3,
    })
    expect(studyResult.success).toBe(false)

    const studyBlocksResult = studyBlocksIntentSchema.safeParse({
      action: 'create',
      block_count: 2,
      subjects: ['Math homework'],
      duration_minutes: 60,
      time_window: 'later_today',
    })
    expect(studyBlocksResult.success).toBe(false)

    const draftResult = draftEmailIntentSchema.safeParse({
      action: 'create',
      subject: 'Hello',
      body: 'Body',
    })
    expect(draftResult.success).toBe(false)

    const negotiateResult = negotiateIntentSchema.safeParse({
      action: 'create',
      with: 'bob@example.com',
      title: 'Project sync',
    })
    expect(negotiateResult.success).toBe(false)
  })
})

describe('createScheduleIntentSchema all-day events', () => {
  it('TC-SC-06: an all-day create without clock times parses', () => {
    const result = scheduleIntentSchema.safeParse({
      action: 'create',
      event: {
        title: "My brother's birthday",
        date: '2026-07-30',
        all_day: true,
        reminder_local_times: ['09:00'],
      },
    })
    expect(result.success).toBe(true)
    if (result.success && result.data.action === 'create') {
      expect(result.data.event.all_day).toBe(true)
      expect(result.data.event.start_time).toBeUndefined()
    }
  })

  it('TC-SC-07: a timed create still requires both clock times', () => {
    const missingEnd = scheduleIntentSchema.safeParse({
      action: 'create',
      event: { title: 'Call', date: '2026-03-02', start_time: '09:00' },
    })
    expect(missingEnd.success).toBe(false)

    const missingBoth = scheduleIntentSchema.safeParse({
      action: 'create',
      event: { title: 'Call', date: '2026-03-02' },
    })
    expect(missingBoth.success).toBe(false)
  })
})

describe('studyBlocksIntentSchema subjects', () => {
  it('TC-SCH-20: accepts an empty subjects array (filled from open assignments later)', () => {
    const intent = studyBlocksIntentSchema.parse({
      action: 'study_blocks',
      block_count: 2,
      subjects: [],
      duration_minutes: 60,
      time_window: 'tonight',
    })
    expect(intent.subjects).toEqual([])
  })

  it('TC-SCH-21: still rejects blank subject strings', () => {
    const result = studyBlocksIntentSchema.safeParse({
      action: 'study_blocks',
      block_count: 2,
      subjects: [''],
      duration_minutes: 60,
    })
    expect(result.success).toBe(false)
  })
})

describe('workflowIntentSchema', () => {
  it('TC-SCH-24: accepts an 11-step compound plan (a trip block plus 10 named activities)', () => {
    // Regression case: a real trip request (1 all-day trip block + 10 named
    // activities within it) used to be silently rejected because the step
    // cap was hardcoded to 10 in two places — this is exactly the shape that
    // failed in production.
    const steps = [
      { action: 'create_event' as const, params: { title: 'Trip', date: '2026-07-21', end_date: '2026-08-20', all_day: true } },
      ...Array.from({ length: 10 }, (_, i) => makeCreateEventStep(i)),
    ]
    const result = workflowIntentSchema.safeParse({ action: 'workflow', steps })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.steps).toHaveLength(11)
  })

  it(`TC-SCH-25: accepts exactly MAX_WORKFLOW_STEPS (${MAX_WORKFLOW_STEPS}) steps`, () => {
    const steps = Array.from({ length: MAX_WORKFLOW_STEPS }, (_, i) => makeCreateEventStep(i))
    const result = workflowIntentSchema.safeParse({ action: 'workflow', steps })
    expect(result.success).toBe(true)
  })

  it('TC-SCH-26: rejects more than MAX_WORKFLOW_STEPS steps', () => {
    const steps = Array.from({ length: MAX_WORKFLOW_STEPS + 1 }, (_, i) => makeCreateEventStep(i))
    const result = workflowIntentSchema.safeParse({ action: 'workflow', steps })
    expect(result.success).toBe(false)
  })
})

describe('webLookupIntentSchema', () => {
  it('TC-SCH-22: accepts a pasted URL or a search query', () => {
    const urlLookup = webLookupIntentSchema.parse({
      action: 'web_lookup',
      query: 'https://media.tri-rail.com/connector?cmd=file&target=schedule.pdf',
    })
    expect(urlLookup.query).toContain('tri-rail.com')

    const searchLookup = webLookupIntentSchema.parse({
      action: 'web_lookup',
      query: 'Boca Tri-Rail weekday departure times after 3pm',
    })
    expect(searchLookup.query).toContain('Tri-Rail')
  })

  it('TC-SCH-23: rejects an empty query', () => {
    const result = webLookupIntentSchema.safeParse({ action: 'web_lookup', query: '' })
    expect(result.success).toBe(false)
  })
})
