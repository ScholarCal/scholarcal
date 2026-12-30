import { deliverSurface, surfaceKey, onePerInstallation } from '../../supabase/functions/_shared/iosSurface'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SupabaseDeviceRepository } from '@/lib/devices/supabaseDeviceStores'
import { deliverPushSubscription, retirePushSubscription, type StoredPushSubscription } from '@/lib/notifications/dispatchPush'
import { ApprovalDesk, type ApprovalActivities, type ApprovalNotifier, type ApprovalRepository, type ApprovalRow, type PublicApproval } from './approvals'
import { approvalPush } from './approvalPush'
import { endApprovalActivity, approvalActivityStartPayload, type LiveActivitySender } from './approvalLiveActivity'
import { deliverApnsLiveActivity } from '@/lib/notifications/deliverMobilePush'

const COLUMNS = 'id,user_id,requested_by_device_id,requested_by_label,request_id,action,detail,status,decided_via,created_at,expires_at,decided_at'

function must(result: { data: any; error: any }, what: string): any {
  if (result.error) throw new Error(`${what}: ${result.error.message ?? 'database error'}`)
  return result.data
}

export class SupabaseApprovalRepository implements ApprovalRepository {
  constructor(private readonly db: SupabaseClient) {}
  private get t() { return (this.db as any).from('agent_approvals') }

  async findByRequestId(userId: string, requestId: string) {
    return (must(await this.t.select(COLUMNS).eq('user_id', userId).eq('request_id', requestId).maybeSingle(), 'approval lookup') ?? null) as ApprovalRow | null
  }
  async findById(userId: string, id: string) {
    return (must(await this.t.select(COLUMNS).eq('user_id', userId).eq('id', id).maybeSingle(), 'approval lookup') ?? null) as ApprovalRow | null
  }
  async countSince(userId: string, since: string) {
    const { count, error } = await this.t.select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
    if (error) throw new Error(`approval count: ${error.message}`)
    return count ?? 0
  }
  async insert(row: Parameters<ApprovalRepository['insert']>[0]) {
    return must(await this.t.insert(row).select(COLUMNS).single(), 'approval insert') as ApprovalRow
  }
  async listPending(userId: string, now: string) {
    return (must(await this.t.select(COLUMNS).eq('user_id', userId).eq('status', 'pending').gt('expires_at', now)
      .order('created_at', { ascending: true }).limit(50), 'approval list') ?? []) as ApprovalRow[]
  }
  async decide(userId: string, id: string, now: string, patch: Parameters<ApprovalRepository['decide']>[3]) {
    return (must(await this.t.update(patch).eq('user_id', userId).eq('id', id).eq('status', 'pending').gt('expires_at', now)
      .select(COLUMNS).maybeSingle(), 'approval answer') ?? null) as ApprovalRow | null
  }
}

/**
 * DEV-036: one push to each of the owner's phones, through the delivery code reminders use.
 *
 * DEV-042: the push is sent at once (it is time-sensitive and must not wait for
 * the dispatcher's minute), and then recorded the way reminders are: one
 * notification_queue row (push channel, already settled, so the dispatcher
 * never sends it again) and one notification_delivery_attempts row per phone
 * with the provider's answer. A failed or missing delivery is visible there.
 */
export class PushApprovalNotifier implements ApprovalNotifier {
  constructor(private readonly db: SupabaseClient, private readonly deliver: typeof deliverPushSubscription = deliverPushSubscription, private readonly now: () => Date = () => new Date(), private readonly sendActivity: LiveActivitySender = deliverApnsLiveActivity) {}

  async asked(approval: PublicApproval, userId: string) {
    const startedAt = this.now().toISOString()
    const { data, error } = await (this.db as any).from('notification_subscriptions')
      .select('channel,provider,endpoint,p256dh,auth,installation_id,updated_at').eq('user_id', userId).eq('enabled', true).eq('channel', 'mobile_push').limit(20)
    if (error) {
      await this.record(approval, userId, startedAt, [], `subscriptions: ${error.message}`)
      throw new Error(`approval push: ${error.message}`)
    }
    const payload = approvalPush(approval)
    const results = await Promise.all(onePerInstallation<StoredPushSubscription>(data ?? []).map(async (subscription) => {
      const result = await deliverSurface(this.db, userId, subscription, surfaceKey(approval.id, payload.data),
        () => this.deliver(subscription, payload),
        token => this.sendActivity(token, approvalActivityStartPayload(approval, this.now().getTime()), Date.parse(approval.expires_at)),
      ).catch((cause: unknown) => ({
        success: false, provider_message_id: null, error: cause instanceof Error ? cause.message : String(cause), disable_subscription: false, error_code: 'APPROVAL_PUSH_THREW',
      }))
      if (result.disable_subscription) await retirePushSubscription(this.db, userId, subscription, result.error_code)
      return { subscription, result }
    }))
    await this.record(approval, userId, startedAt, results, null)
  }

  /** Best effort: a failed record never blocks the request itself. */
  private async record(approval: PublicApproval, userId: string, startedAt: string, results: Array<{ subscription: StoredPushSubscription; result: Awaited<ReturnType<typeof deliverPushSubscription>> }>, failure: string | null) {
    try {
      const payload = approvalPush(approval)
      const delivered = results.find(({ result }) => result.success)
      const firstFailure = results.find(({ result }) => !result.success)?.result
      const finishedAt = this.now().toISOString()
      const failureCode = delivered ? null : failure ? 'APPROVAL_PUSH_LOOKUP_FAILED' : results.length === 0 ? 'PUSH_PERMISSION_REQUIRED' : (firstFailure?.error_code ?? 'APPROVAL_PUSH_FAILED')
      const { data: rows, error } = await (this.db as any).from('notification_queue').upsert({
        user_id: userId,
        entity_type: 'agent_message',
        entity_id: approval.id,
        channel: 'push',
        title: payload.title,
        body: payload.body,
        payload: payload.data,
        scheduled_for: startedAt,
        next_attempt_at: startedAt,
        status: delivered ? 'sent' : 'failed',
        attempts: 1,
        sent_at: delivered ? finishedAt : null,
        failure_code: failureCode,
        last_error: delivered ? null : (failure ?? firstFailure?.error ?? 'No phone has notifications on for ScholarCal'),
        idempotency_key: approvalQueueKey(approval.id),
      }, { onConflict: 'idempotency_key', ignoreDuplicates: true }).select('id')
      if (error) throw new Error(error.message)
      const queueId = (rows as Array<{ id: string }> | null)?.[0]?.id
      if (!queueId || !results.length) return
      const claimToken = crypto.randomUUID()
      const { error: attemptsError } = await (this.db as any).from('notification_delivery_attempts').insert(results.map(({ subscription, result }, index) => ({
        queue_id: queueId,
        attempt_number: index + 1,
        channel: 'push',
        worker_id: 'approval-notifier',
        claim_token: claimToken,
        provider: subscription.provider,
        provider_message_id: result.provider_message_id,
        started_at: startedAt,
        completed_at: finishedAt,
        outcome: result.success ? 'delivered' : 'dead_letter',
        retryable: false,
        error_code: result.success ? null : (result.error_code ?? 'APPROVAL_PUSH_FAILED'),
        error_message: result.success ? null : result.error,
      })))
      if (attemptsError) throw new Error(attemptsError.message)
    } catch (cause) {
      console.warn('[approvals] delivery record not written', { approvalId: approval.id, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }
}

/** One delivery record per approval request. */
export function approvalQueueKey(id: string): string {
  return `approval-push:${id}:push`
}

/** DEV-043: a request answered or taken back ends its Live Activity on every iPhone. */
export class LiveApprovalActivities implements ApprovalActivities {
  constructor(private readonly db: SupabaseClient, private readonly send: LiveActivitySender = deliverApnsLiveActivity, private readonly now: () => Date = () => new Date()) {}
  ended(userId: string, approvalId: string) {
    return endApprovalActivity(this.db as any, this.send, userId, approvalId, this.now().getTime())
  }
}

export function createApprovalDesk(db: SupabaseClient, options: { notify?: boolean } = {}): ApprovalDesk {
  return new ApprovalDesk({
    activities: new LiveApprovalActivities(db),
    approvals: new SupabaseApprovalRepository(db),
    machines: new SupabaseDeviceRepository(db),
    ...(options.notify === false ? {} : { notifier: new PushApprovalNotifier(db) }),
  })
}
