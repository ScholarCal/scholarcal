import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@vercel/blob', () => ({
  put: vi.fn(),
  list: vi.fn(),
  del: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/scheduleImport/parseScheduleSources', () => ({
  parseScheduleSourcesWithAi: vi.fn(),
}))
vi.mock('@/lib/notifications/reminderQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/reminderQueue')>()),
  syncEventReminderQueue: vi.fn(async () => undefined),
}))
vi.mock('@/lib/sharedCalendars/destination', () => ({
  PERSONAL_CALENDAR_ID: 'personal',
  resolveWritableCalendarDestination: vi.fn(),
}))

import { DELETE, GET, POST } from './route'
import { del, list, put } from '@vercel/blob'
import { createClient } from '@/lib/supabase/server'
import { parseScheduleSourcesWithAi } from '@/lib/scheduleImport/parseScheduleSources'
import { resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'
import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SHARED_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BATCH_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function createSupabaseMock(settings: Record<string, unknown> = { timezone: 'America/Jamaica' }) {
  const chain: any = {
    delete: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    contains: vi.fn(() => chain),
    select: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: settings, error: null })),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [{ id: 'event-1' }], error: null }).then(resolve),
  }
  return {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER_ID } }, error: null })) },
    from: vi.fn((_table?: string) => chain),
  }
}

describe('schedules upload route (Vercel Blob storage)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(createClient).mockResolvedValue(createSupabaseMock() as any)
    vi.mocked(resolveWritableCalendarDestination).mockImplementation(async (_db, _userId, targetId) => ({
      ok: true,
      destination: targetId === 'personal'
        ? { kind: 'personal', id: 'personal', name: 'Personal', sharedCalendarId: null, role: null }
        : { kind: 'shared', id: targetId, name: 'Hanna and Ethan', sharedCalendarId: targetId, role: 'owner' },
    }) as any)
  })

  it('TC-SU-01: GET lists blobs under the per-user prefix — no local filesystem', async () => {
    vi.mocked(list).mockResolvedValueOnce({
      blobs: [{
        pathname: `schedule-uploads/${USER_ID}/${BATCH_ID}--Work_Week_1700000000_abc123.pdf`,
        url: 'https://blob.example/Work_Week.pdf',
        uploadedAt: new Date('2026-07-17T12:00:00.000Z'),
        size: 1024,
      }],
    } as any)

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(list).toHaveBeenCalledWith({ prefix: `schedule-uploads/${USER_ID}/` })
    expect(body.images).toEqual([{
      id: `${BATCH_ID}--Work_Week_1700000000_abc123.pdf`,
      name: 'Work_Week_1700000000_abc123.pdf',
      created_at: '2026-07-17T12:00:00.000Z',
      url: `/api/schedules/uploads/${BATCH_ID}--Work_Week_1700000000_abc123.pdf`,
    }])
  })

  it('TC-SU-02: POST stores the upload in Blob (regression: ENOENT mkdir /var/task/tasks) and imports events', async () => {
    vi.mocked(put).mockResolvedValueOnce({
      pathname: `schedule-uploads/${USER_ID}/schedule.pdf`,
      url: 'https://blob.example/schedule.pdf',
    } as any)
    vi.mocked(parseScheduleSourcesWithAi).mockResolvedValueOnce({
      events: [{
        title: 'Work',
        day_of_week: 'monday',
        start_time: '09:00',
        end_time: '17:00',
        location: null,
        notes: null,
      }],
      warnings: [],
    } as any)

    const form = new FormData()
    form.append('images', new File([new Uint8Array([37, 80, 68, 70])], 'schedule.pdf', { type: 'application/pdf' }))
    form.append('duration_weeks', '2')
    form.append('start_date', '2026-07-20')
    form.append('target_calendar_id', 'personal')
    const response = await POST(new Request('http://localhost/api/schedules/upload', {
      method: 'POST',
      body: form,
    }))
    const body = await response.json()

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(put).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^schedule-uploads/${USER_ID}/[0-9a-f-]+--schedule_`)),
      expect.anything(),
      expect.objectContaining({ access: 'public', contentType: 'application/pdf' }),
    )
    expect(body.imported).toBeGreaterThan(0)
    expect(body.images).toHaveLength(1)
    expect(body.target_calendar).toEqual({ id: 'personal', name: 'Personal', kind: 'personal' })
  })

  it('TC-SU-04: POST requires an explicit destination before storing anything', async () => {
    const form = new FormData()
    form.append('images', new File([new Uint8Array([1])], 'schedule.pdf', { type: 'application/pdf' }))

    const response = await POST(new Request('http://localhost/api/schedules/upload', {
      method: 'POST',
      body: form,
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'TARGET_CALENDAR_REQUIRED' })
    expect(put).not.toHaveBeenCalled()
  })

  it('TC-SU-05: POST assigns every imported occurrence to only the selected shared calendar', async () => {
    const supabase = createSupabaseMock()
    vi.mocked(createClient).mockResolvedValueOnce(supabase as any)
    vi.mocked(put).mockResolvedValueOnce({ pathname: 'blob', url: 'https://blob.example/schedule.pdf' } as any)
    vi.mocked(parseScheduleSourcesWithAi).mockResolvedValueOnce({
      events: [{
        title: 'CEN 4010', day_of_week: 'monday', start_time: '09:00', end_time: '10:00',
        location: null, notes: null,
      }],
      warnings: [],
    } as any)

    const form = new FormData()
    form.append('images', new File([new Uint8Array([37, 80, 68, 70])], 'schedule.pdf', { type: 'application/pdf' }))
    form.append('duration_weeks', '2')
    form.append('start_date', '2026-08-24')
    form.append('target_calendar_id', SHARED_ID)

    const response = await POST(new Request('http://localhost/api/schedules/upload', { method: 'POST', body: form }))
    const body = await response.json()
    const insertedRows = supabase.from('user_events').insert.mock.calls
      .map(([value]: [unknown]) => value)
      .find(Array.isArray) as Array<Record<string, unknown>>

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(insertedRows).toHaveLength(2)
    expect(insertedRows.every((row) => row.shared_calendar_id === SHARED_ID)).toBe(true)
    expect(body.target_calendar).toEqual({ id: SHARED_ID, name: 'Hanna and Ethan', kind: 'shared' })
  })

  it('TC-SU-07 (REM-012): every imported occurrence takes the account default reminder and is enqueued', async () => {
    const supabase = createSupabaseMock({ timezone: 'America/New_York', default_reminder_minutes: [15] })
    vi.mocked(createClient).mockResolvedValueOnce(supabase as any)
    vi.mocked(put).mockResolvedValueOnce({ pathname: 'blob', url: 'https://blob.example/schedule.pdf' } as any)
    vi.mocked(parseScheduleSourcesWithAi).mockResolvedValueOnce({
      events: [{
        title: 'CEN 4010', day_of_week: 'monday', start_time: '09:00', end_time: '10:00',
        location: null, notes: null,
      }],
      warnings: [],
    } as any)

    const form = new FormData()
    form.append('images', new File([new Uint8Array([37, 80, 68, 70])], 'schedule.pdf', { type: 'application/pdf' }))
    form.append('duration_weeks', '2')
    form.append('start_date', '2026-08-24')
    form.append('target_calendar_id', 'personal')

    const response = await POST(new Request('http://localhost/api/schedules/upload', { method: 'POST', body: form }))
    const body = await response.json()
    const insertedRows = supabase.from('user_events').insert.mock.calls
      .map(([value]: [unknown]) => value)
      .find(Array.isArray) as Array<Record<string, unknown>>

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(insertedRows).toHaveLength(2)
    // Regression: rows were inserted without reminder_schedule, so the column
    // default [] meant these classes could never remind anyone.
    expect(insertedRows.map((row) => row.reminder_schedule)).toEqual([
      [{ offset_minutes: 15 }],
      [{ offset_minutes: 15 }],
    ])
    // Queue rows only exist when an event is written, so the import enqueues them.
    expect(syncEventReminderQueue).toHaveBeenCalledWith(expect.objectContaining({
      event: expect.objectContaining({ id: 'event-1', timezone: 'America/New_York' }),
      settingsOverride: expect.objectContaining({ default_reminder_minutes: [15] }),
    }))
  })

  it('TC-SU-08 (REM-012): an empty account default stays empty and a reminder failure does not fail the import', async () => {
    const supabase = createSupabaseMock({ timezone: 'UTC', default_reminder_minutes: [] })
    vi.mocked(createClient).mockResolvedValueOnce(supabase as any)
    vi.mocked(syncEventReminderQueue).mockRejectedValueOnce(new Error('queue down'))
    vi.mocked(put).mockResolvedValueOnce({ pathname: 'blob', url: 'https://blob.example/schedule.pdf' } as any)
    vi.mocked(parseScheduleSourcesWithAi).mockResolvedValueOnce({
      events: [{
        title: 'Work', day_of_week: 'monday', start_time: '09:00', end_time: '17:00',
        location: null, notes: null,
      }],
      warnings: [],
    } as any)

    const form = new FormData()
    form.append('images', new File([new Uint8Array([37, 80, 68, 70])], 'schedule.pdf', { type: 'application/pdf' }))
    form.append('duration_weeks', '1')
    form.append('start_date', '2026-08-24')
    form.append('target_calendar_id', 'personal')

    const response = await POST(new Request('http://localhost/api/schedules/upload', { method: 'POST', body: form }))
    const body = await response.json()
    const insertedRows = supabase.from('user_events').insert.mock.calls
      .map(([value]: [unknown]) => value)
      .find(Array.isArray) as Array<Record<string, unknown>>

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(insertedRows.map((row) => row.reminder_schedule)).toEqual([[]])
    expect(body.imported).toBe(1)
    expect(body.warnings).toEqual(['Reminders could not be scheduled for 1 imported event.'])
  })

  it('TC-SU-09 (REM-012): the legacy-schema fallback drops a missing column from the returned projection too', async () => {
    const supabase = createSupabaseMock({ timezone: 'UTC', default_reminder_minutes: [15] })
    const projections: string[] = []
    const userEvents: any = {
      insert: vi.fn((rows: Array<Record<string, unknown>>) => ({
        select: vi.fn(async (projection: string) => {
          projections.push(projection)
          const sendsSource = rows.some((row) => 'source' in row)
          if (sendsSource || projection.split(',').includes('source')) {
            return { data: null, error: { code: '42703', message: 'column "source" does not exist' } }
          }
          return { data: [{ id: 'event-1', user_id: USER_ID, reminder_schedule: [{ offset_minutes: 15 }] }], error: null }
        }),
      })),
    }
    const baseFrom = supabase.from
    supabase.from = vi.fn((table?: string) => (table === 'user_events' ? userEvents : baseFrom(table))) as any
    vi.mocked(createClient).mockResolvedValueOnce(supabase as any)
    vi.mocked(put).mockResolvedValueOnce({ pathname: 'blob', url: 'https://blob.example/schedule.pdf' } as any)
    vi.mocked(parseScheduleSourcesWithAi).mockResolvedValueOnce({
      events: [{ title: 'Work', day_of_week: 'monday', start_time: '09:00', end_time: '17:00', location: null, notes: null }],
      warnings: [],
    } as any)

    const form = new FormData()
    form.append('images', new File([new Uint8Array([37, 80, 68, 70])], 'schedule.pdf', { type: 'application/pdf' }))
    form.append('duration_weeks', '1')
    form.append('start_date', '2026-08-24')
    form.append('target_calendar_id', 'personal')

    const response = await POST(new Request('http://localhost/api/schedules/upload', { method: 'POST', body: form }))
    const body = await response.json()

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(body.imported).toBe(1)
    expect(projections).toHaveLength(2)
    expect(projections[1].split(',')).not.toContain('source')
    expect(syncEventReminderQueue).toHaveBeenCalledWith(expect.objectContaining({
      event: expect.objectContaining({ id: 'event-1', source: 'schedule_upload_ai' }),
    }))
  })

  it('TC-SU-06: deleting a batch removes only that batch files and tagged events', async () => {
    const supabase = createSupabaseMock()
    vi.mocked(createClient).mockResolvedValueOnce(supabase as any)
    vi.mocked(list).mockResolvedValueOnce({
      blobs: [
        { pathname: `schedule-uploads/${USER_ID}/${BATCH_ID}--one.pdf`, url: 'https://blob.example/one', uploadedAt: new Date(), size: 10 },
        { pathname: `schedule-uploads/${USER_ID}/${BATCH_ID}--two.png`, url: 'https://blob.example/two', uploadedAt: new Date(), size: 10 },
        { pathname: `schedule-uploads/${USER_ID}/dddddddd-dddd-4ddd-8ddd-dddddddddddd--other.pdf`, url: 'https://blob.example/other', uploadedAt: new Date(), size: 10 },
      ],
    } as any)

    const response = await DELETE(new Request(
      `http://localhost/api/schedules/upload?id=${BATCH_ID}--one.pdf`,
      { method: 'DELETE' },
    ))

    expect(response.status).toBe(200)
    expect(del).toHaveBeenCalledTimes(2)
    expect(del).toHaveBeenCalledWith('https://blob.example/one')
    expect(del).toHaveBeenCalledWith('https://blob.example/two')
    expect(del).not.toHaveBeenCalledWith('https://blob.example/other')
    expect(supabase.from('user_events').contains).toHaveBeenCalledWith('tags', [`schedule-upload:${BATCH_ID}`])
  })

  it('TC-SU-03: DELETE removes the matching blob and stays idempotent when it is missing', async () => {
    vi.mocked(list).mockResolvedValueOnce({
      blobs: [{
        pathname: `schedule-uploads/${USER_ID}/schedule.pdf`,
        url: 'https://blob.example/schedule.pdf',
        uploadedAt: new Date(),
        size: 10,
      }],
    } as any)

    const response = await DELETE(new Request('http://localhost/api/schedules/upload?id=schedule.pdf', {
      method: 'DELETE',
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(del).toHaveBeenCalledWith('https://blob.example/schedule.pdf')
    expect(body.success).toBe(true)

    vi.mocked(list).mockResolvedValueOnce({ blobs: [] } as any)
    const missing = await DELETE(new Request('http://localhost/api/schedules/upload?id=gone.pdf', {
      method: 'DELETE',
    }))
    expect(missing.status).toBe(200)
    expect(del).toHaveBeenCalledTimes(1)
  })
})
