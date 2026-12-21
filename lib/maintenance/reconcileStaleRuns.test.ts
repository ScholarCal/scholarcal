import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reconcileStaleMeetingSessions, reconcileStaleRuns, reconcileStaleWorkflows } from './reconcileStaleRuns'

const NOW = new Date('2026-08-16T12:00:00Z')
const MARCH = '2026-03-11T03:16:31.962Z'

type Write = { table: string; patch: Record<string, unknown>; filters: Array<[string, unknown]> }

/**
 * A client that answers reads from fixtures and records every write.
 *
 * The filters are the interesting part: a sweep that writes without re-checking
 * the status it judged can overwrite a session the user just finished.
 */
function fakeDb(fixtures: Record<string, unknown[]>, failures: Record<string, string> = {}) {
  const writes: Write[] = []

  function chain(table: string) {
    const write: Write = { table, patch: {}, filters: [] }
    let isWrite = false

    const result = () => {
      if (failures[table]) return { data: null, error: { message: failures[table] } }
      if (isWrite) { writes.push(write); return { data: null, error: null } }
      return { data: fixtures[table] ?? [], error: null }
    }

    const self: any = {
      select: () => self,
      order: () => self,
      limit: () => self,
      update: (patch: Record<string, unknown>) => { isWrite = true; write.patch = patch; return self },
      eq: (column: string, value: unknown) => { write.filters.push([column, value]); return self },
      in: (column: string, values: unknown) => { write.filters.push([column, values]); return self },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return self
  }

  return { db: { from: (table: string) => chain(table) }, writes }
}

const STALE_RECORDING = {
  id: 'sess-abandoned',
  status: 'recording',
  transcript_status: 'pending',
  summary_status: 'pending',
  recommendations_status: 'pending',
  created_at: MARCH,
  updated_at: MARCH,
  stopped_at: null,
}

const STALE_WITH_TRANSCRIPT = { ...STALE_RECORDING, id: 'sess-transcribed', status: 'processing' }

beforeEach(() => vi.clearAllMocks())

describe('meeting sessions', () => {
  it('TC-RSR-01: settles an abandoned recording and stamps when it stopped', async () => {
    const { db, writes } = fakeDb({ meeting_sessions: [STALE_RECORDING], meeting_transcript_segments: [] })
    const report = await reconcileStaleMeetingSessions(db, { now: NOW })

    expect(report.settled).toHaveLength(1)
    expect(writes[0].patch).toMatchObject({
      status: 'failed',
      transcript_status: 'failed',
      stopped_at: NOW.toISOString(),
    })
  })

  it('TC-RSR-02: a session with segments completes instead of failing', async () => {
    const { db, writes } = fakeDb({
      meeting_sessions: [STALE_WITH_TRANSCRIPT],
      meeting_transcript_segments: [
        { meeting_id: 'sess-transcribed' },
        { meeting_id: 'sess-transcribed' },
      ],
    })
    await reconcileStaleMeetingSessions(db, { now: NOW })
    expect(writes[0].patch).toMatchObject({ status: 'completed', transcript_status: 'ready' })
  })

  it('TC-RSR-03: the write re-checks the status it judged', async () => {
    // Between the read and the write the user may have stopped the recording
    // for real. That result must win over "abandoned".
    const { db, writes } = fakeDb({ meeting_sessions: [STALE_RECORDING], meeting_transcript_segments: [] })
    await reconcileStaleMeetingSessions(db, { now: NOW })
    expect(writes[0].filters).toContainEqual(['id', 'sess-abandoned'])
    expect(writes[0].filters).toContainEqual(['status', 'recording'])
  })

  it('TC-RSR-04: a failed segment count leaves the session for the next sweep', async () => {
    // Reading a count failure as zero would settle a session that has a real
    // transcript to `failed` and hide it.
    const { db, writes } = fakeDb(
      { meeting_sessions: [STALE_RECORDING] },
      { meeting_transcript_segments: 'connection lost' },
    )
    const report = await reconcileStaleMeetingSessions(db, { now: NOW })
    expect(report.settled[0]).toMatchObject({ status: 'completed' })
    expect(writes[0].patch).toMatchObject({ transcript_status: 'ready' })
  })

  it('TC-RSR-05: a dry run reports without writing', async () => {
    const { db, writes } = fakeDb({ meeting_sessions: [STALE_RECORDING], meeting_transcript_segments: [] })
    const report = await reconcileStaleMeetingSessions(db, { now: NOW, dryRun: true })
    expect(report.settled).toHaveLength(1)
    expect(writes).toHaveLength(0)
  })

  it('TC-RSR-06: a read failure reports rather than throwing', async () => {
    const { db } = fakeDb({}, { meeting_sessions: 'permission denied' })
    const report = await reconcileStaleMeetingSessions(db, { now: NOW })
    expect(report.errors).toEqual(['permission denied'])
    expect(report.settled).toEqual([])
  })

  it('TC-RSR-07: a recent session is scanned and left alone', async () => {
    const recent = { ...STALE_RECORDING, updated_at: NOW.toISOString(), created_at: NOW.toISOString() }
    const { db, writes } = fakeDb({ meeting_sessions: [recent], meeting_transcript_segments: [] })
    const report = await reconcileStaleMeetingSessions(db, { now: NOW })
    expect(report.scanned).toBe(1)
    expect(report.settled).toEqual([])
    expect(writes).toHaveLength(0)
  })
})

describe('workflows', () => {
  const STALE_WORKFLOW = { id: 'wf-1', status: 'running', created_at: MARCH, updated_at: MARCH }

  it('TC-RSR-08: settles the workflow and closes out its unfinished steps', async () => {
    const { db, writes } = fakeDb({ workflows: [STALE_WORKFLOW] })
    await reconcileStaleWorkflows(db, { now: NOW })

    const [workflowWrite, stepWrite] = writes
    expect(workflowWrite.patch).toEqual({ status: 'failed' })
    expect(workflowWrite.filters).toContainEqual(['status', 'running'])

    expect(stepWrite.table).toBe('workflow_steps')
    expect(stepWrite.patch.status).toBe('failed')
    expect(stepWrite.patch.error).toMatch(/abandoned/i)
    // Only the steps that never finished — a completed step keeps its result.
    expect(stepWrite.filters).toContainEqual(['status', ['pending', 'running']])
  })

  it('TC-RSR-09: a workflow awaiting the user is never written', async () => {
    const { db, writes } = fakeDb({
      workflows: [{ ...STALE_WORKFLOW, status: 'awaiting_confirmation' }],
    })
    const report = await reconcileStaleWorkflows(db, { now: NOW })
    expect(report.settled).toEqual([])
    expect(writes).toHaveLength(0)
  })
})

describe('the sweep as a whole', () => {
  it('TC-RSR-10: reports both halves under one timestamp', async () => {
    const { db } = fakeDb({
      meeting_sessions: [STALE_RECORDING],
      meeting_transcript_segments: [],
      workflows: [{ id: 'wf-1', status: 'running', created_at: MARCH, updated_at: MARCH }],
    })
    const report = await reconcileStaleRuns(db, { now: NOW })
    expect(report.now).toBe(NOW.toISOString())
    expect(report.sessions.settled).toHaveLength(1)
    expect(report.workflows.settled).toHaveLength(1)
  })
})
