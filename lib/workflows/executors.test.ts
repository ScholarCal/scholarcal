import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executeCheckAvailability, executeResolveContact, executeDraftEmail } from './executors'

function createSupabaseMock(overrides: {
  userEventsData?: any[]
  userEventsError?: any
  contactsData?: any[]
  contactsError?: any
} = {}) {
  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_events') {
        const b: any = {
          select: vi.fn(() => b),
          eq: vi.fn(() => b),
          in: vi.fn(() => b),
          or: vi.fn(() => b),
          lt: vi.fn(() => b),
          gt: vi.fn(() => b),
          then: (resolve: any) => Promise.resolve({
            data: overrides.userEventsData ?? [],
            error: overrides.userEventsError ?? null,
          }).then(resolve),
        }
        return b
      }
      if (table === 'contacts') {
        const b: any = {
          select: vi.fn(() => b),
          eq: vi.fn(() => b),
          ilike: vi.fn(() => b),
          limit: vi.fn(() => b),
          then: (resolve: any) => Promise.resolve({
            data: overrides.contactsData ?? [],
            error: overrides.contactsError ?? null,
          }).then(resolve),
        }
        return b
      }
      return {
        insert: vi.fn(() => Promise.resolve({ error: null })),
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            single: vi.fn(() => Promise.resolve({ data: null, error: null })),
          })),
        })),
      }
    }),
  }
  return supabase
}

beforeEach(() => vi.clearAllMocks())

// ── executeCheckAvailability ─────────────────────────────────────────────────

describe('executeCheckAvailability', () => {
  it('TC-EX-01: returns available=true when no conflicts', async () => {
    const supabase = createSupabaseMock({ userEventsData: [] })

    const result = await executeCheckAvailability(supabase, 'user-1', {
      date: '2026-03-01',
      start_time: '14:00',
      end_time: '15:00',
    })

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.available).toBe(true)
      expect(result.result.conflicts).toEqual([])
    }
  })

  it('TC-EX-02: returns available=false when conflicts exist', async () => {
    const supabase = createSupabaseMock({
      userEventsData: [{ id: 'e1', title: 'Existing', start_time: '2026-03-01T14:00:00Z', end_time: '2026-03-01T15:00:00Z' }],
    })

    const result = await executeCheckAvailability(supabase, 'user-1', {
      date: '2026-03-01',
      start_time: '14:00',
      end_time: '15:00',
    })

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.available).toBe(false)
      expect((result.result.conflicts as any[]).length).toBe(1)
    }
  })

  it('TC-EX-03: fails on missing params', async () => {
    const supabase = createSupabaseMock()

    const result = await executeCheckAvailability(supabase, 'user-1', { date: '2026-03-01' })

    expect(result.status).toBe('failed')
  })
})

// ── executeResolveContact ────────────────────────────────────────────────────

describe('executeResolveContact', () => {
  it('TC-EX-04: resolves single matching contact', async () => {
    const supabase = createSupabaseMock({
      contactsData: [{ id: 'c1', name: 'John Doe', email: 'john@example.com', role: 'colleague', organization: null }],
    })

    const result = await executeResolveContact(supabase, 'user-1', { name: 'John' })

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.resolved).toBe(true)
      expect(result.result.email).toBe('john@example.com')
    }
  })

  it('TC-EX-05: returns resolved=false when no contacts match', async () => {
    const supabase = createSupabaseMock({ contactsData: [] })

    const result = await executeResolveContact(supabase, 'user-1', { name: 'Nobody' })

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.resolved).toBe(false)
    }
  })

  it('TC-EX-06: fails on multiple matches', async () => {
    const supabase = createSupabaseMock({
      contactsData: [
        { id: 'c1', name: 'John A', email: 'john.a@example.com', role: null, organization: null },
        { id: 'c2', name: 'John B', email: 'john.b@example.com', role: null, organization: null },
      ],
    })

    const result = await executeResolveContact(supabase, 'user-1', { name: 'John' })

    expect(result.status).toBe('failed')
  })

  it('TC-EX-07: handles no name param gracefully', async () => {
    const supabase = createSupabaseMock()

    const result = await executeResolveContact(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.resolved).toBe(false)
    }
  })
})

// ── executeDraftEmail ────────────────────────────────────────────────────────

describe('executeDraftEmail', () => {
  it('TC-EX-08: returns draft on valid params', async () => {
    const supabase = createSupabaseMock()

    const result = await executeDraftEmail(supabase, 'user-1', {
      to: 'john@example.com',
      subject: 'Hello',
      body: 'Test body',
    })

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      // A draft carries the same agent attribution a sent email does, so the
      // user reviews exactly what the recipient will read. The mock has no
      // resolvable name, hence "your ScholarCal agent".
      expect(result.result.draft).toEqual({
        to: 'john@example.com',
        subject: 'Hello',
        body: 'Test body\n\n--\nThis message was sent by your ScholarCal agent.',
      })
    }
  })

  it('TC-EX-09: fails on missing subject', async () => {
    const supabase = createSupabaseMock()

    const result = await executeDraftEmail(supabase, 'user-1', {
      to: 'john@example.com',
      body: 'Body only',
    })

    expect(result.status).toBe('failed')
  })
})

// ── executeSuggestStudyBlocks ────────────────────────────────────────────────

import { executeSuggestStudyBlocks } from './executors'

function createStudyMock(overrides: {
  tasksData?: any[]
  coursesData?: any[]
  sessionsData?: any[]
  eventsData?: any[]
} = {}) {
  const tableData: Record<string, any[]> = {
    tasks: overrides.tasksData ?? [],
    study_courses: overrides.coursesData ?? [],
    study_sessions: overrides.sessionsData ?? [],
    user_events: overrides.eventsData ?? [],
  }
  const supabase: any = {
    from: vi.fn((table: string) => {
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        in: vi.fn(() => b),
        gte: vi.fn(() => b),
        lte: vi.fn(() => b),
        not: vi.fn(() => b),
        then: (resolve: any) =>
          Promise.resolve({ data: tableData[table] ?? [], error: null }).then(resolve),
      }
      return b
    }),
  }
  return supabase
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

describe('executeSuggestStudyBlocks', () => {
  it('TC-EX-10: suggests blocks from assignments when no study courses exist', async () => {
    const supabase = createStudyMock({
      tasksData: [
        {
          id: 'task-1',
          title: 'Chem problem set',
          due_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
          estimated_hours: 2,
          status: 'ready',
        },
      ],
    })

    const result = await executeSuggestStudyBlocks(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      const blocks = result.result.blocks as any[]
      expect(blocks.length).toBeGreaterThan(0)
      expect(blocks[0].task_id).toBe('task-1')
    }
  })

  it('TC-EX-11: assignments win over engagement-based suggestions when both exist', async () => {
    const supabase = createStudyMock({
      tasksData: [
        {
          id: 'task-1',
          title: 'History essay',
          due_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
          estimated_hours: 2,
          status: 'ready',
        },
      ],
      coursesData: [{ id: 'course-1', name: 'Math', weight: 1, color: null, archived: false }],
    })

    const result = await executeSuggestStudyBlocks(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      const blocks = result.result.blocks as any[]
      expect(blocks.length).toBeGreaterThan(0)
      expect(blocks.every((b) => b.task_id === 'task-1')).toBe(true)
    }
  })

  it('TC-EX-12: completes with friendly message when no tasks and no courses', async () => {
    const supabase = createStudyMock()

    const result = await executeSuggestStudyBlocks(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.result.blocks).toEqual([])
      expect(String(result.result.message)).toMatch(/no assignments or courses/i)
    }
  })

  it('TC-EX-13: overdue assignments are suggested first', async () => {
    const supabase = createStudyMock({
      tasksData: [
        {
          id: 'future',
          title: 'Future homework',
          due_at: new Date(Date.now() + 3 * DAY_MS).toISOString(),
          estimated_hours: 1,
          status: 'ready',
        },
        {
          id: 'late',
          title: 'Overdue lab',
          due_at: new Date(Date.now() - DAY_MS).toISOString(),
          estimated_hours: 1,
          status: 'ready',
        },
      ],
    })

    const result = await executeSuggestStudyBlocks(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      const blocks = result.result.blocks as any[]
      expect(blocks[0].task_id).toBe('late')
      expect(blocks[0].urgency).toBe('overdue')
    }
  })

  it('TC-EX-14: still uses engagement suggestions when courses exist but no tasks', async () => {
    const supabase = createStudyMock({
      coursesData: [{ id: 'course-1', name: 'Math', weight: 1, color: null, archived: false }],
    })

    const result = await executeSuggestStudyBlocks(supabase, 'user-1', {})

    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      const blocks = result.result.blocks as any[]
      // Engagement path proposes course blocks (course_id, no task_id)
      expect(blocks.every((b) => b.course_id === 'course-1')).toBe(true)
    }
  })
})
