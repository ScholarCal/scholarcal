type Db = { from(table: string): any }
type Phone = { provider: string | null; endpoint: string; installation_id?: string | null }
type Result = { success: boolean; error: string | null; provider_message_id: string | null; disable_subscription?: boolean; error_code?: string | null; permanent?: boolean }
type Start = (token: string) => Promise<{ ok: boolean; retireToken?: boolean }>

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export function surfaceKey(job: string, data?: Record<string, unknown> | null) {
  if (!data) return 'job:' + job
  const kind = data.kind
  if (kind === 'agent_approval' && data.approval_id) return 'approval:' + data.approval_id
  if (kind === 'event_reminder' && data.event_id && data.start_time) {
    // Distinct configured reminders are separate notices, even for the same occurrence.
    return JSON.stringify([kind, data.event_id, data.start_time, data.offset_minutes, data.local_time])
  }
  if (kind === 'a2a_reschedule' || kind === 'a2a_scheduling_update' || kind === 'paired_clash') {
    const move = data.moveId ?? data.negotiation_id
    if (move) return JSON.stringify([kind, move, data.decision])
  }
  return 'job:' + job
}

const accepted = { success: true, error: null, provider_message_id: null, disable_subscription: false }

// Reserve before either APNs call, including across Node and Edge processes.
// Only a known failure releases the claim. A crash after APNs accepts a send
// must not turn into a second banner on queue replay.
export async function deliverSurface(db: Db, user: string, phone: Phone, key: string,
  push: () => Promise<Result>, start?: Start): Promise<Result & { disable_subscription: boolean }> {
  const alert = async () => ({ disable_subscription: false, ...await push() })
  if (phone.provider !== 'apns') return alert()
  const installation = phone.installation_id
  const claim = { user_id: user, phone: installation ?? await digest(phone.endpoint), event_key: await digest(key) }
  const { data, error } = await db.from('ios_surface_claims').upsert(claim,
    { onConflict: 'user_id,phone,event_key', ignoreDuplicates: true }).select('phone')
  if (error) return { ...accepted, success: false, error: error.message, error_code: 'IOS_CLAIM_FAILED' }
  if (!data?.length) return accepted

  if (installation && start) {
    try {
      const { data: tokens } = await db.from('live_activity_tokens').select('token')
        .eq('user_id', user).eq('installation_id', installation).eq('kind', 'push_to_start')
        .eq('enabled', true).order('updated_at', { ascending: false }).limit(1)
      const token = tokens?.[0]?.token
      if (token) {
        const result = await start(token)
        if (result.ok) return accepted
        if (result.retireToken) await db.from('live_activity_tokens').update({ enabled: false }).eq('user_id', user).eq('token', token)
      }
    } catch { /* Missing registration or failed start: use the actionable alert. */ }
  }
  const result = await alert().catch((cause: unknown) => ({ ...accepted, success: false, error: String(cause) }))
  if (!result.success) await db.from('ios_surface_claims').delete()
    .eq('user_id', user).eq('phone', claim.phone).eq('event_key', claim.event_key)
  return result
}

// Keep the newest registration even when an earlier attempt would release
// its surface claim. A missing ID cannot distinguish two different phones.
export function onePerInstallation<T extends { installation_id?: string | null; updated_at?: string }>(rows: T[]): T[] {
  const newest = new Map<string, T>()
  for (const row of rows) {
    const id = row.installation_id
    if (!id) continue
    const previous = newest.get(id)
    if (!previous || Date.parse(row.updated_at ?? '') > Date.parse(previous.updated_at ?? '')) newest.set(id, row)
  }
  return rows.filter(row => !row.installation_id || newest.get(row.installation_id) === row)
}

export function deviceJobCollapseId(data?: Record<string, unknown> | null) {
  const thread = data?.thread_id
  return data?.kind === 'device_job' && typeof thread === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(thread)
    ? thread : null
}
