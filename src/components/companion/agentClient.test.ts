import { describe, expect, it, vi } from 'vitest'
import { agentHistory, agentResultTurn, attachmentProblem, CompanionAgentClient, routeCompanionQuestion } from './agentClient'
import type { ChatTurn } from './chatState'

const origin = 'https://scholarcal.com'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('companion agent (CMP-023)', () => {
  it('TC-CMP-AGENT-01: meeting recall goes to meeting search; scheduling, web and everything else to the assistant', () => {
    expect(routeCompanionQuestion('What did Golden say about the deadline?')).toBe('meetings')
    expect(routeCompanionQuestion('Summarize my last meeting')).toBe('meetings')
    // A Google product name is not a request to search the web.
    expect(routeCompanionQuestion('Google Meet: what did we decide in my last meeting?')).toBe('meetings')
    expect(routeCompanionQuestion('Google Voice: what did we discuss in my last call?')).toBe('meetings')
    expect(routeCompanionQuestion('Please google Gemini meeting recap features')).toBe('assistant')
    expect(routeCompanionQuestion('Google meeting recap: best AI tools for Zoom')).toBe('assistant')
    expect(routeCompanionQuestion('Google voice recorder reviews and summarize the results')).toBe('assistant')
    expect(routeCompanionQuestion('Anything from the transcript?', { fromInsight: true })).toBe('meetings')
    expect(routeCompanionQuestion('Who is presenting?', { fromInsight: true })).toBe('meetings')
    expect(routeCompanionQuestion('Schedule a study block tomorrow at 3pm')).toBe('assistant')
    expect(routeCompanionQuestion('Add the action items we discussed as tasks for Friday')).toBe('assistant')
    expect(routeCompanionQuestion('search the web for the CS 61B final date')).toBe('assistant')
    expect(routeCompanionQuestion("What's on my calendar tomorrow?")).toBe('assistant')
    expect(routeCompanionQuestion('Summarize this', { hasAttachments: true })).toBe('assistant')
    // A web request that also says "summarize" is not meeting recall.
    expect(routeCompanionQuestion('open https://example.edu/schedule and summarize it')).toBe('assistant')
    expect(routeCompanionQuestion('search the web and summarize the reviews of the new MacBook')).toBe('assistant')
    // A link that is only mentioned in a meeting question stays meeting recall.
    expect(routeCompanionQuestion('What did the team say about https://example.edu in the meeting?')).toBe('meetings')
  })

  it('TC-CMP-AGENT-02: maps answers with web sources, confirmed events, proposals and conflicts', () => {
    expect(agentResultTurn(200, {
      stage: 'answer', assistant_message: 'The final is Dec 15 (cs61b.org).',
      sources: [{ title: 'CS 61B', url: 'https://cs61b.org/exams' }, { title: 'bad', url: 'javascript:alert(1)' }],
    }, origin, 'c1')).toEqual({
      role: 'assistant', kind: 'agent', text: 'The final is Dec 15 (cs61b.org).',
      sources: [{ title: 'CS 61B', href: 'https://cs61b.org/exams' }], confirm: null, link: null,
    })
    expect(agentResultTurn(200, { stage: 'confirmed', assistant_message: 'Added Study block.', eventId: 'ev 1' }, origin, 'c1'))
      .toMatchObject({ kind: 'agent', text: 'Added Study block.', link: { href: 'https://scholarcal.com/dashboard?event=ev%201', label: 'Open in calendar' } })
    const intent = { action: 'create', event: { title: 'Gym' } }
    expect(agentResultTurn(200, { stage: 'proposed', assistant_message: 'Add Gym at 6?', intent }, origin, 'c1'))
      .toMatchObject({ confirm: { intent, commandId: 'c1', force: false, availabilityOverride: false, label: 'Confirm' } })
    expect(agentResultTurn(200, { stage: 'availability_unverified', intent }, origin, 'c1'))
      .toMatchObject({ confirm: { availabilityOverride: true } })
    expect(agentResultTurn(409, { stage: 'conflict', assistant_message: 'That time is busy.', intent }, origin, 'c1'))
      .toMatchObject({ kind: 'agent', text: 'That time is busy.', confirm: { force: true, label: 'Schedule anyway' } })
    expect(agentResultTurn(200, { stage: 'clarification', assistant_message: 'What time?' }, origin, 'c1'))
      .toMatchObject({ kind: 'agent', text: 'What time?', confirm: null })
    expect(agentResultTurn(200, { stage: 'workflow', assistant_message: 'Working on it.' }, origin, 'c1'))
      .toMatchObject({ link: { label: 'Open in ScholarCal' } })
    expect(agentResultTurn(200, { stage: 'batch_proposal', assistant_message: 'Gym Mon 6pm, Reading Tue 8pm. Add them?', workflow_id: 'wf1' }, origin, 'c1'))
      .toMatchObject({ confirm: { kind: 'workflow', workflowId: 'wf1', stepId: null, label: 'Add all' }, link: null })
    expect(agentResultTurn(200, { stage: 'workflow', workflow_id: 'wf2', awaiting_step: { id: 's1', status: 'awaiting_confirmation' } }, origin, 'c1'))
      .toMatchObject({ confirm: { kind: 'workflow', workflowId: 'wf2', stepId: 's1' } })
  })

  it('TC-CMP-AGENT-03: maps session expiry, usage limits and errors', () => {
    expect(agentResultTurn(401, {}, origin, 'c')).toMatchObject({ kind: 'error', text: 'Your session expired. Sign in to ScholarCal again.' })
    expect(agentResultTurn(429, {
      code: 'USAGE_LIMIT_REACHED', feature: 'ai_scheduling', tier: 'free', limit: 10, used: 10, remaining: 0,
      reset_at: '2026-11-23T00:00:00Z', upgrade_url: '/pricing', recommended_plan: 'pro',
    }, origin, 'c')).toMatchObject({ kind: 'quota', actionHref: 'https://scholarcal.com/pricing' })
    expect(agentResultTurn(500, { error: 'AI is not configured.' }, origin, 'c')).toMatchObject({ kind: 'error', text: 'AI is not configured.' })
  })

  it('TC-CMP-AGENT-04: sends history, timezone, command id and attachment text; Confirm reuses the command id', async () => {
    const fetcher = vi.fn(async (path: string, _init?: RequestInit) => path === '/api/assistant/attachments'
      ? json(200, { attachment_context: 'Syllabus: midterm Oct 3' })
      : path === '/api/assistant/schedule'
        ? json(200, { stage: 'proposed', assistant_message: 'Add the midterm on Oct 3?', intent: { action: 'create' } })
        : json(200, { stage: 'confirmed', assistant_message: 'Added Midterm.', event: { id: 'e9' } }))
    const client = new CompanionAgentClient(fetcher, origin, { timezone: () => 'America/New_York', newId: () => 'cmd-1', sessionId: '00000000-0000-4000-8000-000000000001' })
    const history: ChatTurn[] = [
      { role: 'user', text: 'hi' },
      { role: 'assistant', kind: 'answer', segments: [{ type: 'text', text: 'From ' }, { type: 'cite', ref: 'M1', title: 'Lab sync', href: null }], clarify: null, indexPending: false },
    ]
    const file = new File(['x'], 'syllabus.pdf', { type: 'application/pdf' })
    const read = await client.readAttachments([file])
    expect(read).toEqual({ ok: true, context: 'Syllabus: midterm Oct 3' })
    const turn = await client.ask('add the exams', history, read.ok ? read.context : undefined)
    const body = JSON.parse(String(fetcher.mock.calls[1][1]?.body))
    expect(body).toEqual({
      message: 'add the exams', command_id: 'cmd-1', client_timezone: 'America/New_York',
      session_id: '00000000-0000-4000-8000-000000000001', attachment_context: 'Syllabus: midterm Oct 3',
      history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'From Lab sync' }],
    })
    expect(turn.kind === 'agent' && turn.confirm).toBeTruthy()
    const done = await client.confirm(turn.kind === 'agent' ? turn.confirm! : (null as never))
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({ intent: { action: 'create' }, command_id: 'cmd-1' })
    expect(done).toMatchObject({ text: 'Added Midterm.', link: { href: 'https://scholarcal.com/dashboard?event=e9' } })
  })

  it('TC-CMP-AGENT-05: a conflict on Confirm offers Schedule anyway with force; bad files never upload', async () => {
    const fetcher = vi.fn(async () => json(409, { error: 'Schedule conflict detected', conflicts: [{ title: 'Class' }] }))
    const client = new CompanionAgentClient(fetcher, origin, { newId: () => 'x' })
    const turn = await client.confirm({ kind: 'intent', intent: {}, commandId: 'cmd-2', force: false, availabilityOverride: false, label: 'Confirm' })
    expect(turn).toMatchObject({ kind: 'agent', confirm: { force: true, commandId: 'cmd-2', label: 'Schedule anyway' } })
    expect(attachmentProblem([{ name: 'run.exe', type: 'application/x-msdownload', size: 10 }])).toMatch(/not a supported/)
    expect(attachmentProblem([{ name: 'big.pdf', type: 'application/pdf', size: 9 * 1024 * 1024 }])).toMatch(/larger than 8 MB/)
    // The whole upload must fit the hosting platform's 4.5 MB request cap.
    expect(attachmentProblem([{ name: 'syllabus.pdf', type: 'application/pdf', size: 5 * 1024 * 1024 }])).toMatch(/4 MB or less/)
    expect(attachmentProblem([
      { name: 'a.pdf', type: 'application/pdf', size: 3 * 1024 * 1024 },
      { name: 'b.pdf', type: 'application/pdf', size: 3 * 1024 * 1024 },
    ])).toMatch(/4 MB or less/)
    expect(attachmentProblem([{ name: 'a.pdf', type: 'application/pdf', size: 3 * 1024 * 1024 }])).toBeNull()
    const read = await client.readAttachments([new File(['x'], 'run.exe', { type: 'application/x-msdownload' })])
    expect(read.ok).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('TC-CMP-AGENT-06: history keeps the last exchanges and drops empty turns', () => {
    const turns: ChatTurn[] = Array.from({ length: 20 }, (_, i) => ({ role: 'user', text: i === 19 ? '  ' : `q${i}` }))
    const history = agentHistory(turns, 12)
    expect(history).toHaveLength(12)
    expect(history[history.length - 1]).toEqual({ role: 'user', content: 'q18' })
  })

  it('TC-CMP-AGENT-07: Add all confirms the batch, waits for it and names what was added; Cancel cancels it', async () => {
    let reads = 0
    const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(200, { workflowId: 'wf1', status: 'running' })
      reads++
      return json(200, reads < 2
        ? { workflow: { status: 'running' }, steps: [] }
        : { workflow: { status: 'completed' }, steps: [
          { action: 'create_event', status: 'completed', params: { title: 'Gym' } },
          { action: 'create_event', status: 'completed', params: { title: 'Reading' } },
        ] })
    })
    const client = new CompanionAgentClient(fetcher, origin, { pollIntervalMs: 1 })
    const action = { kind: 'workflow' as const, workflowId: 'wf1', stepId: null, label: 'Add all' }
    const turn = await client.confirm(action)
    expect(fetcher.mock.calls[0][0]).toBe('/api/assistant/workflow/wf1')
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ action: 'confirm_all' })
    expect(turn).toMatchObject({ kind: 'agent', text: 'Done — 2 calendar items are set: Gym, Reading.', link: { label: 'Open in calendar' } })

    const stuck = new CompanionAgentClient(vi.fn(async (_path: string, init?: RequestInit) => json(200, init?.method === 'POST' ? {} : { workflow: { status: 'running' } })), origin, { pollIntervalMs: 1, pollAttempts: 2 })
    expect(await stuck.confirm(action)).toMatchObject({ kind: 'agent', text: expect.stringMatching(/still adding/) })

    const conflict = new CompanionAgentClient(vi.fn(async () => json(409, { error: 'I can’t add this schedule as proposed.', code: 'BATCH_AVAILABILITY_CHANGED' })), origin)
    expect(await conflict.confirm(action)).toMatchObject({ kind: 'error', text: 'I can’t add this schedule as proposed.' })

    const cancel = vi.fn(async () => json(200, {}))
    expect(await new CompanionAgentClient(cancel, origin).decline(action)).toBe('Okay, I left your calendar as it is.')
    expect(JSON.parse(String((cancel.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ action: 'cancel' })
    // Cancel on a paused step stops the workflow; it never skips to the next step.
    const step = { kind: 'workflow' as const, workflowId: 'wf1', stepId: 's1', label: 'Confirm' }
    expect(await new CompanionAgentClient(cancel, origin).decline(step)).toMatch(/stopped/)
    expect(JSON.parse(String((cancel.mock.calls[1] as unknown as [string, RequestInit])[1].body))).toEqual({ action: 'cancel' })
    expect(await new CompanionAgentClient(vi.fn(async () => json(500, {})), origin).decline(step)).toMatch(/could not cancel/)
  })

  it('TC-CMP-AGENT-08: a conflict found while the batch runs asks for Schedule anyway (resolve_conflict force)', async () => {
    const fetcher = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(200, {})
      return json(200, { workflow: { status: 'paused' }, steps: [], awaitingStep: { id: 's2', status: 'awaiting_conflict_resolution' } })
    })
    const client = new CompanionAgentClient(fetcher, origin, { pollIntervalMs: 1 })
    const turn = await client.confirm({ kind: 'workflow', workflowId: 'wf1', stepId: null, label: 'Add all' })
    expect(turn).toMatchObject({ kind: 'agent', confirm: { kind: 'workflow', stepId: 's2', resolution: 'force', label: 'Schedule anyway' } })
    fetcher.mockClear()
    await client.confirm((turn as unknown as { confirm: Parameters<typeof client.confirm>[0] }).confirm)
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ action: 'resolve_conflict', step_id: 's2', resolution: 'force' })
    expect(agentResultTurn(200, { stage: 'workflow', workflow_id: 'wf3', awaiting_step: { id: 's9', status: 'awaiting_conflict_resolution' } }, origin, 'c'))
      .toMatchObject({ confirm: { resolution: 'force', stepId: 's9' } })
  })
})
