export type EventCommandOperation = 'create' | 'update' | 'cancel'

export type EventCommandClaim =
  | { state: 'claimed'; commandId: string | null; compatibilityMode: boolean }
  | { state: 'in_progress'; commandId: string; compatibilityMode: false }
  | {
      state: 'replayed'
      commandId: string
      eventId: string | null
      status: 'committed' | 'partially_synced'
      receipt: Record<string, unknown>
      compatibilityMode: false
    }

export type CompletedEventCommand = Extract<EventCommandClaim, { state: 'replayed' }> & {
  operation: EventCommandOperation
}

function missingClaimRpc(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { code?: unknown; message?: unknown }
  const code = String(value.code ?? '')
  const message = String(value.message ?? '').toLowerCase()
  return code === 'PGRST202' || (message.includes('claim_event_command') && message.includes('not found'))
}

export async function claimEventCommand(db: any, input: {
  idempotencyKey: string
  operation: EventCommandOperation
  expectedVersion?: number | null
  /** Set only after application-level API-key authentication. */
  trustedUserId?: string
}): Promise<EventCommandClaim> {
  if (typeof db?.rpc !== 'function') {
    return { state: 'claimed', commandId: null, compatibilityMode: true }
  }
  const { data, error } = input.trustedUserId
    ? await db.rpc('claim_event_command_for_user', {
      p_user_id: input.trustedUserId,
      p_idempotency_key: input.idempotencyKey,
      p_operation: input.operation,
      p_expected_version: input.expectedVersion ?? null,
    })
    : await db.rpc('claim_event_command', {
      p_idempotency_key: input.idempotencyKey,
      p_operation: input.operation,
      p_expected_version: input.expectedVersion ?? null,
    })
  if (error) {
    if (missingClaimRpc(error)) return { state: 'claimed', commandId: null, compatibilityMode: true }
    throw new Error(error.message ?? 'Failed to claim event command')
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row || row.claimed === true) {
    return {
      state: 'claimed',
      commandId: typeof row?.command_id === 'string' ? row.command_id : null,
      compatibilityMode: false,
    }
  }
  if (row.command_status === 'processing') {
    return { state: 'in_progress', commandId: row.command_id, compatibilityMode: false }
  }
  if (row.command_status === 'committed' || row.command_status === 'partially_synced') {
    return {
      state: 'replayed',
      commandId: row.command_id,
      eventId: typeof row.user_event_id === 'string' ? row.user_event_id : null,
      status: row.command_status,
      receipt: row.receipt && typeof row.receipt === 'object' ? row.receipt : {},
      compatibilityMode: false,
    }
  }
  return { state: 'in_progress', commandId: row.command_id, compatibilityMode: false }
}

/**
 * Look up a durable command receipt without first knowing which operation the
 * model will extract. This is suitable for a request-boundary replay check,
 * before settings, quota, retrieval, or model work begins.
 */
export async function findAnyCompletedEventCommand(db: any, input: {
  idempotencyKey: string
}): Promise<CompletedEventCommand | null> {
  try {
    const table = db?.from?.('event_commands')
    if (!table || typeof table.select !== 'function') return null
    const selected = table.select('id,user_event_id,operation,status,receipt')
    if (!selected || typeof selected.eq !== 'function') return null
    const filtered = selected.eq('idempotency_key', input.idempotencyKey)
    if (!filtered || typeof filtered.maybeSingle !== 'function') return null
    const { data, error } = await filtered.maybeSingle()
    if (error) {
      const code = String(error.code ?? '')
      if (code === '42P01' || code === 'PGRST205') return null
      throw new Error(error.message ?? 'Failed to look up event command')
    }
    if (!data
      || (data.operation !== 'create' && data.operation !== 'update' && data.operation !== 'cancel')
      || (data.status !== 'committed' && data.status !== 'partially_synced')) return null
    return {
      state: 'replayed',
      commandId: data.id,
      eventId: typeof data.user_event_id === 'string' ? data.user_event_id : null,
      operation: data.operation,
      status: data.status,
      receipt: data.receipt && typeof data.receipt === 'object' ? data.receipt : {},
      compatibilityMode: false,
    }
  } catch (error) {
    // Older deployments may not yet have the additive command table. Only
    // suppress shape/missing-table failures; genuine database errors surface.
    const message = error instanceof Error ? error.message.toLowerCase() : ''
    if (message.includes('is not a function') || message.includes('event_commands')) return null
    throw error
  }
}

export async function findCompletedEventCommand(db: any, input: {
  idempotencyKey: string
  operation: EventCommandOperation
}): Promise<Extract<EventCommandClaim, { state: 'replayed' }> | null> {
  const completed = await findAnyCompletedEventCommand(db, {
    idempotencyKey: input.idempotencyKey,
  })
  if (!completed || completed.operation !== input.operation) return null
  return completed
}

export async function failEventCommand(db: any, input: {
  idempotencyKey: string
  error: string
  /** Owner of the command. Required whenever db bypasses RLS (service role / API keys). */
  userId?: string
}): Promise<void> {
  let query = db.from('event_commands').update({
    status: 'failed',
    error: input.error.slice(0, 2000),
    updated_at: new Date().toISOString(),
  }).eq('idempotency_key', input.idempotencyKey).eq('status', 'processing')
  if (input.userId) query = query.eq('user_id', input.userId)
  await query
}
