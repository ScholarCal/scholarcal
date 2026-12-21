/**
 * One-off repair: give upcoming assistant / schedule-upload events that were
 * stored with `reminder_schedule = []` their owner's default reminders.
 *
 * Why: before 66ebaa8 (2026-09-18 18:32:10Z) the assistant confirm path stored
 * [] when the model gave no reminder minutes, and the schedule-upload route
 * never applied defaults at all (fixed by REM-012). Neither path could express
 * "no reminder", so [] on these rows means "not set", not "none".
 *
 * Selection (all must hold):
 *   - source 'ai' created before the cutoff, or source 'schedule_upload_ai'
 *     (any age: the upload path was still broken when this ran);
 *   - reminder_schedule is exactly [] (re-checked in the UPDATE, so re-runs and
 *     rows edited meanwhile are left alone);
 *   - status not canceled/completed/deleted, starting more than 2 minutes out;
 *   - the owner has a non-empty default_reminder_minutes (others are reported
 *     and skipped, even for all-day events);
 *   - version is still 1, i.e. nobody edited the event after creating it. An
 *     edited row may have had its reminders cleared on purpose (PATCH keeps
 *     source and created_at), so it is reported and left alone.
 *
 * Recurrence: there are no template rows to skip. commitEvent series store the
 * root as the first real occurrence (is_recurring, no parent) plus one child
 * row per occurrence, and uploads store one is_recurring row per occurrence, so
 * every selected row is a concrete occurrence with its own start_time.
 *
 * Write: the schedule is built with buildCreatedEventReminderSchedule, the same
 * function new events use for reminder_mode 'default'. There is no lib helper
 * for a reminder-only update (commitEvent rewrites status/source/description),
 * so the update mirrors PATCH /api/events: version + 1 with a compare-and-set
 * on the old version, then syncEventReminderQueue for the updated row, which
 * writes notification_queue jobs with the usual idempotency keys. last_command_id
 * is left untouched (negotiation and replay recovery look rows up by it).
 *
 * Usage (from the repo root):
 *   npx -y tsx --env-file=<prod.env> scripts/repairMissingReminders.ts --dry-run
 *   npx -y tsx --env-file=<prod.env> scripts/repairMissingReminders.ts [--limit N]
 *   npx -y tsx --env-file=<prod.env> scripts/repairMissingReminders.ts --resync <id,id,...>
 * The update and the queue sync are separate writes. If a queue sync fails,
 * the run prints the event ids; --resync re-runs syncEventReminderQueue for
 * those ids (it only touches rows whose schedule is no longer empty).
 * Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY. Prints counts,
 * truncated user ids and event titles only — never keys or tokens.
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { buildCreatedEventReminderSchedule } from '@/lib/notifications/defaultReminders'
import {
  syncEventReminderQueue,
  type ReminderScheduleEntry,
  type ReminderSettingsRow,
} from '@/lib/notifications/reminderQueue'

export const ASSISTANT_FIX_CUTOFF = '2026-09-18T18:32:10Z'
export const REPAIR_SOURCES = ['ai', 'schedule_upload_ai'] as const
export const MIN_LEAD_MS = 2 * 60_000
const INACTIVE_STATUSES = ['canceled', 'completed', 'deleted']
const SETTINGS_COLUMNS = 'user_id,default_reminder_minutes,synced_event_reminders,timezone,notify_in_app,notify_email,notify_push,notify_sms,phone_number,phone_verified_at,sms_opt_out_at'

export type CandidateRow = {
  id: string
  user_id: string
  title: string
  start_time: string
  end_time: string | null
  all_day: boolean | null
  status: string | null
  source: string | null
  created_at: string
  version: number | null
  reminder_schedule: unknown
}

export type UserSettings = ReminderSettingsRow & {
  user_id: string
  default_reminder_minutes: number[] | null
}

export type PlannedRepair = { row: CandidateRow; schedule: ReminderScheduleEntry[] }

export type RepairPlan = {
  repairs: PlannedRepair[]
  skippedNoDefaults: Map<string, number>
  skippedOther: { tooSoon: number; notEligible: number; edited: number }
}

export const shortId = (id: string) => id.slice(0, 8)

/** Pure selection + schedule building, so the rules are testable without a database. */
export function planRepair(
  rows: CandidateRow[],
  settingsByUser: Map<string, UserSettings>,
  now: Date,
): RepairPlan {
  const plan: RepairPlan = { repairs: [], skippedNoDefaults: new Map(), skippedOther: { tooSoon: 0, notEligible: 0, edited: 0 } }
  for (const row of rows) {
    const eligibleSource = row.source === 'schedule_upload_ai'
      || (row.source === 'ai' && Date.parse(row.created_at) < Date.parse(ASSISTANT_FIX_CUTOFF))
    const emptySchedule = Array.isArray(row.reminder_schedule) && row.reminder_schedule.length === 0
    const active = !INACTIVE_STATUSES.includes(row.status ?? '')
    if (!eligibleSource || !emptySchedule || !active) {
      plan.skippedOther.notEligible += 1
      continue
    }
    if (Number(row.version ?? 1) > 1) {
      plan.skippedOther.edited += 1
      continue
    }
    if (Date.parse(row.start_time) <= now.getTime() + MIN_LEAD_MS) {
      plan.skippedOther.tooSoon += 1
      continue
    }
    const settings = settingsByUser.get(row.user_id)
    const defaults = (settings?.default_reminder_minutes ?? []).filter((m) => Number.isInteger(m) && m >= 0)
    if (!settings || defaults.length === 0) {
      plan.skippedNoDefaults.set(row.user_id, (plan.skippedNoDefaults.get(row.user_id) ?? 0) + 1)
      continue
    }
    const schedule = buildCreatedEventReminderSchedule(settings, { start_time: row.start_time, all_day: row.all_day })
    if (schedule.length === 0) {
      plan.skippedNoDefaults.set(row.user_id, (plan.skippedNoDefaults.get(row.user_id) ?? 0) + 1)
      continue
    }
    plan.repairs.push({ row, schedule })
  }
  return plan
}

function parseArgs(argv: string[]) {
  const limitIndex = argv.indexOf('--limit')
  const limit = limitIndex >= 0 ? Number(argv[limitIndex + 1]) : null
  if (limit !== null && (!Number.isInteger(limit) || limit <= 0)) throw new Error('--limit needs a positive integer')
  const resyncIndex = argv.indexOf('--resync')
  const resyncIds = resyncIndex >= 0
    ? (argv[resyncIndex + 1] ?? '').split(',').map((id) => id.trim()).filter(Boolean)
    : null
  if (resyncIds && resyncIds.length === 0) throw new Error('--resync needs a comma-separated list of event ids')
  return { dryRun: argv.includes('--dry-run'), limit, resyncIds }
}

/** Retry queue sync for events whose schedule was already repaired. */
async function resync(db: any, ids: string[], dryRun: boolean) {
  const { data, error } = await db
    .from('user_events')
    .select('id,user_id,title,start_time,end_time,all_day,status,source,version,reminder_schedule')
    .in('id', ids)
  if (error) throw new Error(`resync query failed: ${error.message}`)
  const rows = ((data ?? []) as Array<CandidateRow>).filter(
    (row) => Array.isArray(row.reminder_schedule) && row.reminder_schedule.length > 0,
  )
  console.log(`${dryRun ? '[dry-run] ' : ''}resync: requested=${ids.length} found_with_schedule=${rows.length}`)
  if (dryRun) return
  const failed: string[] = []
  for (const row of rows) {
    try {
      await syncEventReminderQueue({ db, event: row as any })
    } catch (queueError) {
      failed.push(row.id)
      console.error(`queue sync failed for event ${row.id}: ${queueError instanceof Error ? queueError.message : String(queueError)}`)
    }
  }
  console.log(`resync done: synced=${rows.length - failed.length} failed=${failed.length}${failed.length ? ` retry with --resync ${failed.join(',')}` : ''}`)
  if (failed.length > 0) process.exitCode = 1
}

async function loadCandidates(db: any, now: Date): Promise<CandidateRow[]> {
  const rows: CandidateRow[] = []
  const pageSize = 500
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('user_events')
      .select('id,user_id,title,start_time,end_time,all_day,status,source,created_at,version,reminder_schedule')
      .in('source', [...REPAIR_SOURCES])
      .eq('reminder_schedule', '[]')
      .gt('start_time', now.toISOString())
      .not('status', 'in', `(${INACTIVE_STATUSES.join(',')})`)
      .order('start_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) throw new Error(`candidate query failed: ${error.message}`)
    rows.push(...((data ?? []) as CandidateRow[]))
    if (!data || data.length < pageSize) break
  }
  return rows
}

async function loadSettings(db: any, userIds: string[]): Promise<Map<string, UserSettings>> {
  const map = new Map<string, UserSettings>()
  if (userIds.length === 0) return map
  const { data, error } = await db.from('user_settings').select(SETTINGS_COLUMNS).in('user_id', userIds)
  if (error) throw new Error(`settings query failed: ${error.message}`)
  for (const row of (data ?? []) as UserSettings[]) map.set(row.user_id, row)
  return map
}

function summarize(repairs: PlannedRepair[]) {
  const byUser = new Map<string, { bySource: Record<string, number>; samples: string[]; schedule: string }>()
  for (const { row, schedule } of repairs) {
    const entry = byUser.get(row.user_id) ?? { bySource: {}, samples: [], schedule: JSON.stringify(schedule) }
    entry.bySource[row.source ?? 'null'] = (entry.bySource[row.source ?? 'null'] ?? 0) + 1
    if (entry.samples.length < 10) entry.samples.push(`${row.start_time}  ${row.title}${row.all_day ? ' (all-day)' : ''}`)
    byUser.set(row.user_id, entry)
  }
  for (const [userId, entry] of byUser) {
    console.log(`user ${shortId(userId)}  ${JSON.stringify(entry.bySource)}  schedule=${entry.schedule}`)
    for (const sample of entry.samples) console.log(`    ${sample}`)
  }
}

async function main() {
  const { dryRun, limit, resyncIds } = parseArgs(process.argv.slice(2))
  const db = createAdminClient() as any
  const now = new Date()
  if (resyncIds) return resync(db, resyncIds, dryRun)

  const candidates = await loadCandidates(db, now)
  const settingsByUser = await loadSettings(db, [...new Set(candidates.map((row) => row.user_id))])
  const plan = planRepair(candidates, settingsByUser, now)
  const repairs = limit ? plan.repairs.slice(0, limit) : plan.repairs

  console.log(`${dryRun ? '[dry-run] ' : ''}candidates=${candidates.length} to_repair=${plan.repairs.length}${limit ? ` (limit ${limit} -> ${repairs.length})` : ''} too_soon=${plan.skippedOther.tooSoon} edited_skipped=${plan.skippedOther.edited} not_eligible=${plan.skippedOther.notEligible}`)
  for (const [userId, count] of plan.skippedNoDefaults) {
    console.log(`skipped user ${shortId(userId)}: ${count} event(s), default_reminder_minutes is empty or null`)
  }
  summarize(repairs)
  if (dryRun) return

  let updated = 0
  let changedMeanwhile = 0
  const queueFailures: string[] = []
  for (const { row, schedule } of repairs) {
    const expectedVersion = Number(row.version ?? 1)
    const { data, error } = await db
      .from('user_events')
      .update({ reminder_schedule: schedule, version: expectedVersion + 1 })
      .eq('id', row.id)
      .eq('user_id', row.user_id)
      .eq('version', expectedVersion)
      .eq('reminder_schedule', '[]')
      .select('id,user_id,title,start_time,end_time,all_day,status,source,version,reminder_schedule')
      .maybeSingle()
    if (error) throw new Error(`update failed for ${row.id}: ${error.message}`)
    if (!data) {
      changedMeanwhile += 1
      continue
    }
    updated += 1
    try {
      await syncEventReminderQueue({ db, event: data, settingsOverride: settingsByUser.get(row.user_id) ?? null })
    } catch (queueError) {
      queueFailures.push(row.id)
      console.error(`queue sync failed for event ${row.id}: ${queueError instanceof Error ? queueError.message : String(queueError)}`)
    }
  }
  console.log(`done: updated=${updated} changed_meanwhile=${changedMeanwhile} queue_failures=${queueFailures.length}`)
  if (queueFailures.length > 0) {
    console.log(`retry the queue sync with: --resync ${queueFailures.join(',')}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && /repairMissingReminders\.ts$/.test(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
