import {
  syncEventReminderQueue,
  type ReminderSettingsRow,
} from './reminderQueue'

export type ReminderReconciliationResult = {
  scanned: number
  replanned: number
  failed: number
  truncated: boolean
}
/**
 * Rebuild upcoming queue plans after a notification preference changes.
 *
 * The event's schedule remains untouched; only its channel projection is
 * refreshed. This means enabling email adds email jobs, disabling push cancels
 * push jobs, and toggling synced reminders affects provider events without
 * overwriting any per-event timing customizations.
 */
export class ReminderSettingsReconciler {
  constructor(
    private readonly db: any,
    private readonly userId: string,
    private readonly settings: ReminderSettingsRow,
  ) {}

  async reconcileUpcoming({
    now = new Date(),
    limit = 1_000,
    concurrency = 10,
  }: {
    now?: Date
    limit?: number
    concurrency?: number
  } = {}): Promise<ReminderReconciliationResult> {
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 5_000))
    const batchSize = Math.max(1, Math.min(Math.trunc(concurrency), 25))
    const { data, error } = await this.db
      .from('user_events')
      .select('id,user_id,title,start_time,end_time,all_day,status,version,reminder_schedule,source')
      .eq('user_id', this.userId)
      .gt('end_time', now.toISOString())
      .not('reminder_schedule', 'is', null)
      .order('start_time', { ascending: true })
      .limit(boundedLimit + 1)

    if (error) throw new Error(`Could not load upcoming reminders: ${error.message}`)

    const rows = (data ?? []).slice(0, boundedLimit)
    let replanned = 0
    let failed = 0
    for (let index = 0; index < rows.length; index += batchSize) {
      const batch = rows.slice(index, index + batchSize)
      const outcomes = await Promise.all(batch.map(async (event: any) => {
        try {
          await syncEventReminderQueue({
            db: this.db,
            event,
            now,
            settingsOverride: this.settings,
          })
          return true
        } catch (reconcileError) {
          console.error('[reminders.settings.reconcile.event_failed]', {
            eventId: event.id,
            userId: this.userId,
            error: reconcileError instanceof Error ? reconcileError.message : String(reconcileError),
          })
          return false
        }
      }))
      replanned += outcomes.filter(Boolean).length
      failed += outcomes.filter((success) => !success).length
    }

    return {
      scanned: rows.length,
      replanned,
      failed,
      truncated: (data?.length ?? 0) > boundedLimit,
    }
  }
}
