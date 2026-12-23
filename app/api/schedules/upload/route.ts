import { NextResponse } from 'next/server'
import path from 'node:path'
import { del, list, put } from '@vercel/blob'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { createClient } from '@/lib/supabase/server'
import {
  parseScheduleSourcesWithAi,
  type ScheduleSourceInput,
} from '@/lib/scheduleImport/parseScheduleSources'
import {
  SCHEDULE_UPLOAD_BATCH_TAG_PREFIX,
} from '@/lib/scheduleImport/materializeRecurringSchedule'
import {
  PERSONAL_CALENDAR_ID,
  resolveWritableCalendarDestination,
} from '@/lib/sharedCalendars/destination'
import { normalizeTimezone } from '@/lib/utils/timezone'
import { scheduleRows, scheduleReminders, UPLOAD_SETTINGS_COLUMNS } from '@/lib/scheduleImport/writeSchedule'
import { resyncSharedReminderTwins } from '@/lib/notifications/reminderQueue'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_FILES = 5
const MAX_FILE_BYTES = 8 * 1024 * 1024 // 8MB
// Returned for reminder enqueueing. Optional columns are only projected while
// the insert still sends them, so the legacy-schema fallback keeps working.
const INSERTED_EVENT_BASE_COLUMNS = ['id', 'user_id', 'title', 'start_time', 'end_time', 'all_day', 'status', 'version']
const INSERTED_EVENT_OPTIONAL_COLUMNS = ['source', 'reminder_schedule']
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Uploads live in Vercel Blob (the serverless filesystem is read-only, and
// /tmp does not survive across invocations), keyed per user.
function getUserUploadPrefix(userId: string): string {
  return `schedule-uploads/${userId}/`
}

function sanitizeFilename(name: string): string {
  const ext = path.extname(name).toLowerCase()
  const base = path.basename(name, ext).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60)
  const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'].includes(ext) ? ext : '.png'
  return `${base || 'schedule'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`
}

function uploadBatchIdFromFilename(filename: string): string | null {
  const separator = filename.indexOf('--')
  if (separator <= 0) return null
  const candidate = filename.slice(0, separator)
  return UUID_PATTERN.test(candidate) ? candidate : null
}

function displayUploadFilename(filename: string): string {
  const batchId = uploadBatchIdFromFilename(filename)
  return batchId ? filename.slice(batchId.length + 2) : filename
}

function listSortDesc(a: { created_at: string }, b: { created_at: string }): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
}

async function insertRecurringRowsWithFallback(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rows: Array<Record<string, unknown>>
) {
  const optionalColumns = ['color', 'tags', 'source', 'location', 'is_recurring', 'recurrence_rule', 'reminder_schedule']
  const supported = new Set(optionalColumns)
  let currentRows = rows.map((row) => ({ ...row }))

  for (let attempt = 0; attempt <= optionalColumns.length; attempt++) {
    const { data, error } = await supabase
      .from('user_events')
      .insert(currentRows as never)
      .select([
        ...INSERTED_EVENT_BASE_COLUMNS,
        ...INSERTED_EVENT_OPTIONAL_COLUMNS.filter((column) => supported.has(column)),
      ].join(','))

    if (!error) {
      return { data, error: null as null }
    }

    if (error.code === '42703') {
      const missing = optionalColumns.find((column) => error.message?.includes(column))
      if (missing && supported.has(missing)) {
        supported.delete(missing)
        currentRows = currentRows.map((row) => {
          const next = { ...row }
          delete next[missing]
          return next
        })
        continue
      }
    }

    return { data: null, error }
  }

  return {
    data: null,
    error: { message: 'Failed to insert recurring rows due to schema mismatch after retries.' },
  }
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const prefix = getUserUploadPrefix(user.id)
  const { blobs } = await list({ prefix })
  const images = blobs
    .filter((blob) => /\.(png|jpe?g|webp|pdf)$/i.test(blob.pathname))
    .map((blob) => {
      const name = path.posix.basename(blob.pathname)
      return {
        id: name,
        name: displayUploadFilename(name),
        created_at: new Date(blob.uploadedAt).toISOString(),
        url: `/api/schedules/uploads/${encodeURIComponent(name)}`,
      }
    })

  images.sort(listSortDesc)
  return NextResponse.json({ images })
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const form = await request.formData()
    const files = form.getAll('images').filter((v): v is File => v instanceof File)
    const durationWeeksRaw = String(form.get('duration_weeks') ?? '4')
    const sourceTag = String(form.get('source_tag') ?? 'schedule-upload').trim() || 'schedule-upload'
    const startDateRaw = String(form.get('start_date') ?? '')
    const targetCalendarId = String(form.get('target_calendar_id') ?? '').trim()
    const durationWeeks = Math.max(1, Math.min(52, parseInt(durationWeeksRaw, 10) || 4))
    const startDate = startDateRaw || new Date().toISOString().slice(0, 10)

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)
      || Number.isNaN(new Date(`${startDate}T12:00:00Z`).getTime())
      || new Date(`${startDate}T12:00:00Z`).toISOString().slice(0, 10) !== startDate) {
      return NextResponse.json({ error: 'Invalid start_date' }, { status: 400 })
    }
    if (!targetCalendarId) {
      return NextResponse.json({
        error: 'Choose the calendar that should receive this schedule.',
        code: 'TARGET_CALENDAR_REQUIRED',
      }, { status: 400 })
    }

    if (targetCalendarId !== PERSONAL_CALENDAR_ID && !UUID_PATTERN.test(targetCalendarId)) {
      return NextResponse.json({ error: 'Invalid target calendar', code: 'INVALID_TARGET_CALENDAR' }, { status: 400 })
    }

    const destinationResult = await resolveWritableCalendarDestination(
      supabase as any,
      user.id,
      targetCalendarId,
    )
    if (!destinationResult.ok) {
      return NextResponse.json({
        error: destinationResult.message,
        code: destinationResult.code,
      }, { status: 403 })
    }
    const { destination } = destinationResult
    const sharedCalendarId = destination.sharedCalendarId

    const { data: settings } = await (supabase as any)
      .from('user_settings')
      .select(UPLOAD_SETTINGS_COLUMNS)
      .eq('user_id', user.id)
      .maybeSingle()
    const timezoneCandidate = normalizeTimezone(settings?.timezone)
    let timezone = 'UTC'
    try {
      Intl.DateTimeFormat(undefined, { timeZone: timezoneCandidate })
      timezone = timezoneCandidate
    } catch {
      // Legacy invalid values must not make an otherwise valid import fail.
    }
    if (files.length === 0) {
      return NextResponse.json({ error: 'At least one schedule file is required' }, { status: 400 })
    }
    if (files.length > MAX_FILES) {
      return NextResponse.json({ error: `Maximum ${MAX_FILES} files per upload` }, { status: 400 })
    }

    const prefix = getUserUploadPrefix(user.id)
    const uploadBatchId = crypto.randomUUID()

    const saved: Array<{ id: string; name: string; url: string; mimeType: string; base64: string }> = []

    for (const file of files) {
      const bytes = Buffer.from(await file.arrayBuffer())
      if (bytes.byteLength > MAX_FILE_BYTES) {
        return NextResponse.json({ error: `File too large: ${file.name}` }, { status: 400 })
      }

      const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png')
      const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
      if (!allowed.includes(mimeType)) {
        return NextResponse.json({ error: `Unsupported file type: ${file.name}` }, { status: 400 })
      }

      const filename = `${uploadBatchId}--${sanitizeFilename(file.name)}`
      await put(`${prefix}${filename}`, bytes, {
        access: 'public',
        contentType: mimeType,
        addRandomSuffix: false,
      })

      saved.push({
        id: filename,
        name: filename,
        url: `/api/schedules/uploads/${encodeURIComponent(filename)}`,
        mimeType,
        base64: bytes.toString('base64'),
      })
    }

    const sources: ScheduleSourceInput[] = saved.map((f) => (
      f.mimeType === 'application/pdf'
        ? { kind: 'pdf', mimeType: 'application/pdf', base64: f.base64, filename: f.name }
        : { kind: 'image', mimeType: f.mimeType, base64: f.base64, filename: f.name }
    ))

    const parsed = await parseScheduleSourcesWithAi(sources)

    if (parsed.events.length === 0) {
      return NextResponse.json({
        imported: 0,
        warnings: parsed.warnings.length > 0 ? parsed.warnings : ['No recurring schedule blocks were detected.'],
        images: saved.map(({ id, name, url }) => ({ id, name: displayUploadFilename(name), url })),
      })
    }

    const rows = scheduleRows({
      userId: user.id, parsedEvents: parsed.events, durationWeeks, startDate, timezone,
      sourceTag, uploadBatchId, destination: { sharedCalendarId },
    }, settings)

    const { data: inserted, error: insertError } = await insertRecurringRowsWithFallback(supabase, rows)

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 })
    }

    const warnings = await scheduleReminders(supabase, inserted ?? [], settings, timezone, user.id, parsed.warnings)

    await (supabase as any).from('audit_events').insert({
      user_id: user.id,
      entity_type: 'schedule_upload',
      entity_id: uploadBatchId,
      event_type: 'SCHEDULE_IMAGE_IMPORTED',
      actor_type: 'user',
      actor_id: user.id,
      payload: {
        image_count: saved.length,
        duration_weeks: durationWeeks,
        parsed_events: parsed.events.length,
        imported_events: inserted?.length ?? 0,
        source_tag: sourceTag,
        target_calendar_id: targetCalendarId,
        shared_calendar_id: sharedCalendarId,
        timezone,
        warnings: parsed.warnings,
      },
    })

    return NextResponse.json({
      imported: inserted?.length ?? 0,
      parsed_events: parsed.events.length,
      warnings,
      target_calendar: {
        id: destination.id,
        name: destination.name,
        kind: destination.kind,
      },
      images: saved.map(({ id, name, url }) => ({ id, name: displayUploadFilename(name), url })),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Schedule upload failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const url = new URL(request.url)
    const fileId = (url.searchParams.get('id') ?? '').trim()
    if (!fileId) {
      return NextResponse.json({ error: 'Missing id query param' }, { status: 400 })
    }
    if (fileId.includes('/') || fileId.includes('..')) {
      return NextResponse.json({ error: 'Invalid file id' }, { status: 400 })
    }

    const uploadBatchId = uploadBatchIdFromFilename(fileId)

    try {
      const { blobs } = await list({ prefix: getUserUploadPrefix(user.id) })
      const matches = uploadBatchId
        ? blobs.filter((blob) => path.posix.basename(blob.pathname).startsWith(`${uploadBatchId}--`))
        : blobs.filter((blob) => path.posix.basename(blob.pathname) === fileId)
      await Promise.all(matches.map((blob) => del(blob.url)))
    } catch {
      // If the blob doesn't exist, continue with calendar cleanup for idempotency.
    }

    let deleteEventsQuery = supabase
      .from('user_events')
      .delete()
      .eq('user_id', user.id as never)
      .eq('source', 'schedule_upload_ai' as never)

    // New uploads carry an immutable batch tag, so deleting one saved schedule
    // removes only its events. Legacy uploads predate that association; retain
    // their historical all-schedule cleanup behavior so old rows remain
    // removable rather than becoming orphaned forever.
    if (uploadBatchId) {
      deleteEventsQuery = deleteEventsQuery.contains('tags', [`${SCHEDULE_UPLOAD_BATCH_TAG_PREFIX}${uploadBatchId}`] as never)
    }

    const { data: deletedRows, error: deleteEventsError } = await deleteEventsQuery.select('id,title,start_time,shared_calendar_id')

    if (deleteEventsError) {
      return NextResponse.json({ error: deleteEventsError.message }, { status: 500 })
    }

    // REM-013: deleting personal copies hands reminders back to any shared
    // copy of the same event that was suppressed as their twin.
    const deletedPersonal = ((deletedRows ?? []) as Array<{ id: string; title?: string | null; start_time?: string | null; shared_calendar_id?: string | null }>)
      .filter((row) => row.shared_calendar_id == null && row.title && row.start_time)
    if (deletedPersonal.length) {
      await resyncSharedReminderTwins({
        db: supabase,
        userId: user.id,
        keys: deletedPersonal.map((row) => ({ title: row.title, start_time: row.start_time })),
        excludeIds: deletedPersonal.map((row) => row.id),
      })
    }

    await (supabase as any).from('audit_events').insert({
      user_id: user.id,
      entity_type: 'schedule_upload',
      entity_id: uploadBatchId ?? user.id,
      event_type: 'SCHEDULE_UPLOAD_DELETED',
      actor_type: 'user',
      actor_id: user.id,
      payload: {
        file_id: fileId,
        upload_batch_id: uploadBatchId,
        removed_events: deletedRows?.length ?? 0,
      },
    })

    return NextResponse.json({
      success: true,
      removed_file: fileId,
      removed_events: deletedRows?.length ?? 0,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Schedule delete failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
