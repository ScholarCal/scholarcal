import { createHash } from 'node:crypto'
import { z } from 'zod'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'
import { parseScheduleSourcesWithAi, type ScheduleSourceInput } from './parseScheduleSources'
import { SCHEDULE_UPLOAD_BATCH_TAG_PREFIX } from './materializeRecurringSchedule'
import { isDate } from './term'
import { scheduleReminders, scheduleRows, UPLOAD_SETTINGS_COLUMNS } from './writeSchedule'
import type { ScheduleProposal } from './proposal'

const limit = 8 * 1024 * 1024
const date = z.string().refine(isDate)
const bounds = z.object({ term_start: date.optional(), term_end: date.optional() })
const timezone = z.string().min(1).max(64).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
})
const hints = bounds.extend({
  calendar_id: z.union([z.literal('personal'), z.string().uuid()]).default('personal'),
  timezone: timezone.optional(),
  source_tag: z.string().trim().min(1).max(64).default('schedule-upload'),
})
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const classes = z.array(z.object({
  title: z.string().trim().min(1).max(255),
  day_of_week: z.enum(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']),
  start_time: clock, end_time: clock, location: z.string().max(500).nullish(), notes: z.string().max(2000).nullish(),
}).refine(e => e.start_time !== e.end_time)).min(1).max(64)

function error(message: string, status: number) {
  return Response.json({ error: message }, { status })
}

async function source(file: File): Promise<ScheduleSourceInput | null> {
  const filename = file.name
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!bytes.length) return null
  if (/\.(ics|csv)$/i.test(filename) && !bytes.includes(0)) {
    return { kind: 'text', filename, text: bytes.toString('utf8') }
  }
  const head = bytes.subarray(0, 12).toString('latin1')
  const base64 = bytes.toString('base64')
  if (head.startsWith('%PDF-')) return { kind: 'pdf', mimeType: 'application/pdf', filename, base64 }
  const mimeType = head.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : head.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : head.startsWith('RIFF') && head.endsWith('WEBP') ? 'image/webp' : null
  return mimeType ? { kind: 'image', mimeType, filename, base64 } : null
}

// Both authentication paths use the same private proposal store. Every read
// and commit is scoped to the verified principal, including receipt replays.
export class ScheduleImports {
  private constructor(private db: import('@supabase/supabase-js').SupabaseClient, private owner: string) {}

  static async handle(request: Request, id?: string) {
    try {
      let owner: string
      if (request.headers.has('authorization')) {
        const auth = await authenticateAgentKey(request, 'agent:write')
        if (!auth.ok) return auth.response
        owner = auth.principal.userId
      } else {
        const { data, error: failure } = await (await createClient()).auth.getUser()
        if (failure || !data.user) return error('Sign in to import a schedule.', 401)
        owner = data.user.id
      }
      const aiDenied = await aiPermissionGate(owner)
      if (aiDenied) return aiDenied
      const service = new ScheduleImports(createAdminClient() as unknown as ScheduleImports['db'], owner)
      return await (id === undefined ? service.propose(request) : service.confirm(request, id))
    } catch {
      return error('Could not process the schedule. Please try again.', 500)
    }
  }

  private async settings() {
    const { data, error: failure } = await this.db.from('user_settings').select(UPLOAD_SETTINGS_COLUMNS)
      .eq('user_id', this.owner).maybeSingle()
    if (failure) throw failure
    return data as unknown as import('@/lib/notifications/reminderQueue').ReminderSettingsRow & import('@/lib/notifications/defaultReminders').DefaultReminderSettings | null
  }

  private async propose(request: Request) {
    const max = limit + 65536
    if (Number(request.headers.get('content-length')) > max) return error('Upload at most 8 MB.', 413)
    const reader = request.body?.getReader()
    if (!reader) return error('Choose a file.', 400)
    const parts: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if ((total += value.length) > max) {
        await reader.cancel()
        return error('Upload at most 8 MB.', 413)
      }
      parts.push(value)
    }
    const form = await new Response(Buffer.concat(parts), { headers: request.headers }).formData().catch(() => null)
    if (!form) return error('Expected multipart form data.', 400)
    const files = form.getAll('file').filter((item): item is File => typeof item !== 'string')
    if (files.length < 1 || files.length > 5) return error('Choose one to five files.', 400)
    if (files.reduce((sum, file) => sum + file.size, 0) > limit) return error('Upload at most 8 MB.', 413)
    const input = hints.safeParse(Object.fromEntries(form))
    if (!input.success) return error('Check calendar, term dates and time zone.', 400)
    const h = input.data
    const access = await resolveWritableCalendarDestination(this.db, this.owner, h.calendar_id)
    if (!access.ok) return error(access.message, 403)
    const sources: ScheduleSourceInput[] = []
    for (const file of files) {
      const parsed = await source(file)
      if (!parsed) return error('Use a PDF, CSV, ICS, PNG, JPEG or WebP file.', 415)
      sources.push(parsed)
    }
    const settings = await this.settings()
    const zone = h.timezone ?? timezone.catch('UTC').parse(settings?.timezone)
    const fingerprint = createHash('sha256').update(JSON.stringify([h, zone, sources.map(s => s.kind === 'text' ? s.text : s.base64)])).digest('hex')
    const find = () => this.db.from('schedule_imports').select('id,proposal,receipt')
      .eq('user_id', this.owner).eq('fingerprint', fingerprint).maybeSingle()
    const existing = await find()
    if (existing.error) throw existing.error
    if (existing.data) {
      const { id, proposal, receipt } = existing.data
      if (!receipt) return Response.json({ ...proposal, id })

      const remaining = await this.db.from('user_events').select('id')
        .eq('user_id', this.owner).eq('source', 'schedule_upload_ai')
        .contains('tags', [SCHEDULE_UPLOAD_BATCH_TAG_PREFIX + id]).limit(1)
      if (remaining.error) throw remaining.error
      if (remaining.data.length) return Response.json(receipt)

      // Free the digest only for a fully deleted batch. The old id retains its
      // receipt, and simultaneous uploads still converge via the unique index.
      const retired = await this.db.from('schedule_imports').update({ fingerprint: 'retired:' + id })
        .eq('user_id', this.owner).eq('id', id).eq('fingerprint', fingerprint)
      if (retired.error) throw retired.error
    }
    const parsed = await parseScheduleSourcesWithAi(sources).catch(() => null)
    if (!parsed) return error('Could not read this document. Try a clearer schedule or a different format.', 422)
    const events = classes.safeParse(parsed.events)
    if (!events.success) return error('No usable weekly timetable found. Check class days and times.', 422)
    const proposal: Omit<ScheduleProposal, 'id'> = {
      status: 'needs_confirmation', calendar_id: h.calendar_id, calendar_name: access.destination.name,
      timezone: zone, term_start: h.term_start ?? parsed.term_start ?? null, term_end: h.term_end ?? parsed.term_end ?? null,
      events: events.data, warnings: parsed.warnings,
    }
    const saved = await this.db.from('schedule_imports').insert({
      user_id: this.owner, fingerprint, proposal, source_tag: h.source_tag,
    }).select('id,proposal,receipt').single()
    const result = saved.error?.code === '23505' ? await find() : saved
    if (!result.data || result.error) throw result.error
    return Response.json(result.data.receipt ?? { ...result.data.proposal, id: result.data.id })
  }

  private async confirm(request: Request, id: string) {
    if (!z.string().uuid().safeParse(id).success) return error('Invalid proposal id.', 400)
    const body = await request.text()
    let corrections: unknown = {}
    try {
      if (body) corrections = JSON.parse(body)
    } catch {
      return error('Expected a JSON object.', 400)
    }
    const changes = bounds.strict().safeParse(corrections)
    if (!changes.success) return error('Only valid term dates may be adjusted.', 400)
    const { data, error: failure } = await this.db.from('schedule_imports').select('proposal,source_tag,receipt')
      .eq('id', id).eq('user_id', this.owner).maybeSingle()
    if (failure) throw failure
    if (!data) return error('Proposal not found.', 404)
    const proposal = data.proposal as ScheduleProposal
    const access = await resolveWritableCalendarDestination(this.db, this.owner, proposal.calendar_id)
    if (!access.ok) return error(access.message, 403)
    if (data.receipt) return Response.json(data.receipt)
    const startDate = changes.data.term_start ?? proposal.term_start
    const termEnd = changes.data.term_end ?? proposal.term_end
    if (!startDate || !termEnd || termEnd < startDate || Date.parse(termEnd) - Date.parse(startDate) > 365 * 86400000) {
      return error('Choose a start and end within one year.', 400)
    }
    const settings = await this.settings()
    const rows = scheduleRows({
      userId: this.owner, parsedEvents: proposal.events, startDate, termEnd, timezone: proposal.timezone,
      sourceTag: data.source_tag, uploadBatchId: id, destination: access.destination,
    }, settings)
    if (!rows.length) return error('No meetings fall within these dates.', 400)
    const result = await this.db.rpc('commit_schedule_import', {
      p_user: this.owner, p_id: id, p_rows: rows, p_start: startDate, p_end: termEnd,
    })
    if (result.error || !result.data?.receipt) throw result.error
    const { receipt, rows: inserted } = result.data
    if (!inserted?.length) return Response.json(receipt)
    const warnings = await scheduleReminders(this.db, inserted, settings, proposal.timezone, this.owner, proposal.warnings)
    return Response.json({ ...receipt, warnings })
  }
}
