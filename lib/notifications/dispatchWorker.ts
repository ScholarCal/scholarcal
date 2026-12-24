import { deliverSurface, surfaceKey, onePerInstallation } from '../../supabase/functions/_shared/iosSurface'
import { countdownStarter } from '../../supabase/functions/_shared/liveActivityDispatch'
import { deliverApnsLiveActivity } from './deliverMobilePush'
import { deliverPushSubscription, retirePushSubscription, type StoredPushSubscription } from '@/lib/notifications/dispatchPush'
import { summarizePushFanout } from '../../supabase/functions/_shared/pushTokenErrors'
import { DUPLICATE_REMINDER_CODE, findDuplicateReminderTwin } from '../../supabase/functions/_shared/reminderTwins'
import { deliverEmailReminder } from '@/lib/notifications/deliverEmail'
import { deliverSms } from '@/lib/notifications/deliverSms'
import {
  SMS_BLOCK_MESSAGES,
  evaluateSmsConsent,
  isPermanentSmsBlock,
  type SmsConsentRow,
} from '@/lib/notifications/smsConsent'
import { composeSms } from '@/lib/notifications/smsMessage'
import { isSyncedReminderSource } from '@/lib/notifications/reminderSources'
import { isInQuietHours, nextQuietHoursEnd, type QuietHours } from '@/lib/reminders/planner'

export type ClaimedNotificationJob = {
  id: string
  user_id: string
  entity_type?:
    | 'event'
    | 'task'
    | 'booking'
    | 'contact_request'
    | 'contact_connection'
    | 'calendar_invitation'
    | 'agent_message'
    | 'study_card'
    // ORG-004/005/006: payload.event_id opens the event, like reminders.
    | 'organization'
    | 'event_assignment'
    | 'event_work_item'
  channel: 'in_app' | 'push' | 'web_push' | 'email' | 'sms'
  title: string
  body: string
  payload: Record<string, unknown> | null
  claim_token: string
  expires_at?: string | null
}

type UserDeliverySettings = SmsConsentRow & {
  notify_in_app?: boolean | null
  notify_push?: boolean | null
  notify_email?: boolean | null
  quiet_hours_enabled?: boolean | null
  quiet_hours_start?: string | null
  quiet_hours_end?: string | null
  timezone?: string | null
  sms_opt_in_at?: string | null
  synced_event_reminders?: boolean | null
}

type DeliveryOutcome = {
  success: boolean
  retryable: boolean
  provider: string | null
  providerMessageId: string | null
  errorCode: string | null
  errorMessage: string | null
}

export type DispatchSummary = {
  scanned: number
  processed: number
  sent: number
  retrying: number
  dead_letter: number
  expired: number
  deferred: number
  obsolete: number
  failed: number
}

type DispatchDependencies = {
  deliverPush?: typeof deliverPushSubscription
  deliverEmail?: typeof deliverEmailReminder
  deliverSms?: typeof deliverSms
}

function permanentConfigurationFailure(message: string) {
  const normalized = message.toLowerCase()
  return normalized.includes('not configured')
    || normalized.includes('missing')
    || normalized.includes('not installed')
    || normalized.includes('unsupported')
    || normalized.includes('mail scope')
    || normalized.includes('no email provider')
}

export function notificationBodyWithActionUrl(
  body: string,
  payload: Record<string, unknown> | null | undefined,
): string {
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  return url ? `${body}\n\nRespond: ${url}` : body
}

async function pushOutcome(
  db: any,
  job: ClaimedNotificationJob,
  deliver: typeof deliverPushSubscription,
): Promise<DeliveryOutcome> {
  const { data: subscriptions, error } = await db
    .from('notification_subscriptions')
    .select('channel,provider,endpoint,p256dh,auth,installation_id,updated_at')
    .eq('user_id', job.user_id)
    .eq('enabled', true)
    .limit(20)

  if (error) {
    return {
      success: false,
      retryable: true,
      provider: 'push',
      providerMessageId: null,
      errorCode: 'PUSH_SUBSCRIPTION_LOOKUP_FAILED',
      errorMessage: error.message,
    }
  }
  if (!subscriptions?.length) {
    return {
      success: false,
      retryable: false,
      provider: 'push',
      providerMessageId: null,
      errorCode: 'PUSH_PERMISSION_REQUIRED',
      errorMessage: 'No active push subscriptions found',
    }
  }

  const results: Awaited<ReturnType<typeof deliverPushSubscription>>[] = []
  for (const subscription of onePerInstallation<StoredPushSubscription>(subscriptions)) {
    const key = surfaceKey(job.id, job.payload)
    const result = await deliverSurface(db, job.user_id, subscription, key, () => deliver(subscription as StoredPushSubscription, {
      title: job.title,
      body: job.body,
      data: {
        ...(job.payload ?? {}),
        notification_job_id: job.id,
        expires_at: job.expires_at,
      },
    }), countdownStarter(db, deliverApnsLiveActivity, job, Date.now(), key))
    if (result.disable_subscription) {
      await retirePushSubscription(db, job.user_id, subscription as StoredPushSubscription, result.error_code)
    }
    results.push(result)
  }

  const outcome = summarizePushFanout(results, permanentConfigurationFailure)
  return { ...outcome, provider: 'push' }
}

async function deliverJob(
  db: any,
  job: ClaimedNotificationJob,
  settings: UserDeliverySettings | undefined,
  dependencies: Required<DispatchDependencies>,
): Promise<DeliveryOutcome> {
  // Settings are permission at delivery time too. A reminder may have been
  // queued before the user switched a channel off; the stale job must not win
  // that race. SMS has stricter consent handling below.
  const masterEnabled = settings?.notify_in_app !== false
  const preferenceEnabled = job.channel === 'in_app'
    ? masterEnabled
    : job.channel === 'push' || job.channel === 'web_push'
      ? masterEnabled && settings?.notify_push === true
      : job.channel === 'email'
        ? masterEnabled && settings?.notify_email === true
        : masterEnabled
  const syncedEventEnabled = settings?.synced_event_reminders !== false
    || !isSyncedReminderSource(job.payload?.source)
  if (!preferenceEnabled || !syncedEventEnabled) {
    return {
      success: false,
      retryable: false,
      provider: job.channel,
      providerMessageId: null,
      errorCode: syncedEventEnabled
        ? 'NOTIFICATION_CHANNEL_DISABLED'
        : 'SYNCED_EVENT_REMINDERS_DISABLED',
      errorMessage: syncedEventEnabled
        ? 'This notification channel is disabled in Settings'
        : 'Reminders for synced calendar events are disabled in Settings',
    }
  }

  if (job.channel === 'in_app') {
    return {
      success: true,
      retryable: false,
      provider: 'in_app',
      providerMessageId: null,
      errorCode: null,
      errorMessage: null,
    }
  }
  if (job.channel === 'push' || job.channel === 'web_push') {
    return pushOutcome(db, job, dependencies.deliverPush)
  }
  if (job.channel === 'email') {
    const result = await dependencies.deliverEmail(db, job.user_id, {
      title: job.title,
      body: notificationBodyWithActionUrl(job.body, job.payload),
      payload: job.payload ?? undefined,
    })
    const message = result.error ?? 'Email delivery failed'
    return {
      success: result.success,
      retryable: !result.success && !permanentConfigurationFailure(message),
      provider: result.provider ?? 'email',
      providerMessageId: result.provider_message_id ?? null,
      errorCode: result.success ? null : 'EMAIL_PROVIDER_FAILED',
      errorMessage: result.success ? null : message,
    }
  }

  // Consent is re-checked at send time, not just at enqueue time. A job can sit
  // in the queue for hours, and a STOP that arrived in between must stop this
  // message — the queued job is not permission.
  const consent = evaluateSmsConsent(settings)
  if (!consent.canSend) {
    return {
      success: false,
      retryable: !isPermanentSmsBlock(consent.reason),
      provider: 'twilio',
      providerMessageId: null,
      errorCode: `SMS_${consent.reason.toUpperCase()}`,
      errorMessage: SMS_BLOCK_MESSAGES[consent.reason],
    }
  }

  const composed = composeSms({
    title: job.title,
    body: job.body,
    url: typeof job.payload?.url === 'string' ? job.payload.url : null,
    includeOptOut: !settings?.sms_opt_in_at,
  })
  const result = await dependencies.deliverSms(consent.phoneNumber, composed.text)
  const message = result.error ?? 'SMS delivery failed'
  return {
    success: result.success,
    retryable: !result.success && !permanentConfigurationFailure(message),
    provider: 'twilio',
    providerMessageId: result.provider_message_id,
    errorCode: result.success ? null : 'SMS_PROVIDER_FAILED',
    errorMessage: result.success ? null : message,
  }
}

async function heartbeat(
  db: any,
  schedulerId: string,
  phase: 'started' | 'completed' | 'failed',
  now: Date,
  metrics: Record<string, unknown> = {},
  errorMessage: string | null = null,
) {
  const { error } = await db.rpc('heartbeat_notification_scheduler', {
    p_scheduler_id: schedulerId,
    p_phase: phase,
    p_metrics: metrics,
    p_error: errorMessage,
    p_now: now.toISOString(),
  })
  if (error) throw new Error(`Scheduler heartbeat failed: ${error.message}`)
}

export async function dispatchDueNotifications({
  db,
  now = new Date(),
  limit = 100,
  schedulerId = 'api-reminders-dispatch',
  dependencies = {},
}: {
  db: any
  now?: Date
  limit?: number
  schedulerId?: string
  dependencies?: DispatchDependencies
}): Promise<DispatchSummary> {
  const deliveryDependencies: Required<DispatchDependencies> = {
    deliverPush: dependencies.deliverPush ?? deliverPushSubscription,
    deliverEmail: dependencies.deliverEmail ?? deliverEmailReminder,
    deliverSms: dependencies.deliverSms ?? deliverSms,
  }
  const summary: DispatchSummary = {
    scanned: 0,
    processed: 0,
    sent: 0,
    retrying: 0,
    dead_letter: 0,
    expired: 0,
    deferred: 0,
    obsolete: 0,
    failed: 0,
  }

  await heartbeat(db, schedulerId, 'started', now)
  try {
    const { data, error } = await db.rpc('claim_notification_jobs', {
      p_worker_id: schedulerId,
      p_limit: limit,
      p_now: now.toISOString(),
      p_lease_seconds: 120,
    })
    if (error) throw new Error(`Notification claim failed: ${error.message}`)

    const jobs = (data ?? []) as ClaimedNotificationJob[]
    summary.scanned = jobs.length
    const userIds = [...new Set(jobs.map((job) => job.user_id))]
    const settingsMap = new Map<string, UserDeliverySettings>()
    if (userIds.length) {
      const { data: settings, error: settingsError } = await db
        .from('user_settings')
        .select('user_id,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone,notify_in_app,notify_push,notify_email,phone_number,notify_sms,phone_verified_at,sms_opt_out_at,sms_opt_in_at,synced_event_reminders')
        .in('user_id', userIds)
      if (settingsError) throw new Error(`Notification settings lookup failed: ${settingsError.message}`)
      for (const row of settings ?? []) settingsMap.set(row.user_id, row)
    }

    for (const job of jobs) {
      const { data: claimIsCurrent, error: validationError } = await db.rpc('notification_claim_is_current', {
        p_queue_id: job.id,
        p_claim_token: job.claim_token,
        p_now: now.toISOString(),
      })
      if (validationError) throw new Error(`Notification claim validation failed: ${validationError.message}`)
      if (!claimIsCurrent) {
        summary.processed += 1
        summary.obsolete += 1
        continue
      }

      // REM-013 safety net: a shared-calendar copy whose personal twin exists
      // was queued before the twin appeared (or by an older build). Settle it
      // without delivering; the personal copy's reminder is the one sent.
      let duplicate: Awaited<ReturnType<typeof findDuplicateReminderTwin>> = null
      try {
        duplicate = await findDuplicateReminderTwin(db, job)
      } catch (error) {
        // Fail open: a duplicate reminder beats a missing one.
        console.warn('[reminders.dispatch.twin_lookup_failed]', {
          queueId: job.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      if (duplicate) {
        const { data: suppressedStatus, error: suppressError } = await db.rpc('complete_notification_job', {
          p_queue_id: job.id,
          p_claim_token: job.claim_token,
          p_success: false,
          p_retryable: false,
          p_provider: job.channel,
          p_provider_message_id: null,
          p_error_code: DUPLICATE_REMINDER_CODE,
          p_error_message: `Same event is on your own calendar (${duplicate.twinEventId}); only that copy reminds`,
          p_now: now.toISOString(),
        })
        if (suppressError) throw new Error(`Notification settlement failed: ${suppressError.message}`)
        summary.processed += 1
        if (suppressedStatus === 'expired') summary.expired += 1
        else summary.dead_letter += 1
        summary.failed += 1
        continue
      }

      const settings = settingsMap.get(job.user_id)
      if (job.channel !== 'in_app' && settings?.quiet_hours_enabled) {
        const policy: QuietHours = {
          enabled: true,
          start: settings.quiet_hours_start || '22:00',
          end: settings.quiet_hours_end || '08:00',
        }
        const timezone = settings.timezone || 'UTC'
        let quiet = false
        let availableAt: Date | null = null
        try {
          quiet = isInQuietHours(now, policy, timezone)
          availableAt = quiet ? nextQuietHoursEnd(now, policy, timezone) : null
        } catch {
          // A malformed profile timezone must not strand the claim forever.
          quiet = isInQuietHours(now, policy, 'UTC')
          availableAt = quiet ? nextQuietHoursEnd(now, policy, 'UTC') : null
        }
        if (quiet && availableAt) {
          const { data: deferredStatus, error: deferError } = await db.rpc('defer_notification_job', {
            p_queue_id: job.id,
            p_claim_token: job.claim_token,
            p_available_at: availableAt.toISOString(),
            p_reason: `Quiet hours active until ${availableAt.toISOString()}`,
            p_now: now.toISOString(),
          })
          if (deferError) throw new Error(`Notification defer failed: ${deferError.message}`)
          summary.processed += 1
          if (deferredStatus === 'expired') {
            summary.expired += 1
            summary.failed += 1
          } else {
            summary.deferred += 1
          }
          continue
        }
      }

      let outcome: DeliveryOutcome
      try {
        outcome = await deliverJob(db, job, settings, deliveryDependencies)
      } catch (error) {
        outcome = {
          success: false,
          retryable: true,
          provider: job.channel,
          providerMessageId: null,
          errorCode: 'DELIVERY_ADAPTER_ERROR',
          errorMessage: error instanceof Error ? error.message : 'Delivery adapter error',
        }
      }

      const { data: finalStatus, error: completeError } = await db.rpc('complete_notification_job', {
        p_queue_id: job.id,
        p_claim_token: job.claim_token,
        p_success: outcome.success,
        p_retryable: outcome.retryable,
        p_provider: outcome.provider,
        p_provider_message_id: outcome.providerMessageId,
        p_error_code: outcome.errorCode,
        p_error_message: outcome.errorMessage,
        p_now: now.toISOString(),
      })
      if (completeError) throw new Error(`Notification settlement failed: ${completeError.message}`)

      summary.processed += 1
      if (finalStatus === 'sent') summary.sent += 1
      else if (finalStatus === 'retry') {
        summary.retrying += 1
        summary.failed += 1
      } else if (finalStatus === 'expired') {
        summary.expired += 1
        summary.failed += 1
      } else {
        summary.dead_letter += 1
        summary.failed += 1
      }
    }

    await heartbeat(db, schedulerId, 'completed', new Date(), summary)
    return summary
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Notification dispatch failed'
    await heartbeat(db, schedulerId, 'failed', new Date(), summary, message).catch(() => undefined)
    throw error
  }
}
