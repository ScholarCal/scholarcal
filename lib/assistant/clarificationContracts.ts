export type ClarificationContractStatus = 'pending' | 'resolved' | 'expired' | 'canceled' | 'failed'

export type ClarificationContractType =
  | 'study_blocks_duration'
  | 'booking_duration'
  | 'booking_contact'
  | 'booking_preferred_window'
  | 'confirm_negotiation_email'

export type ClarificationContractRow = {
  id: string
  user_id: string
  session_id: string
  contract_type: ClarificationContractType
  status: ClarificationContractStatus
  prompt: string
  payload: Record<string, unknown>
  resolution: Record<string, unknown> | null
  source: string
  expires_at: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

type DbClient = {
  from: (table: string) => any
}

function normalizeSessionId(sessionId: string | null | undefined) {
  const trimmed = typeof sessionId === 'string' ? sessionId.trim() : ''
  return trimmed || 'legacy'
}

export async function getLatestPendingClarificationContract(
  db: DbClient,
  userId: string,
  sessionId?: string | null,
): Promise<ClarificationContractRow | null> {
  const resolvedSessionId = normalizeSessionId(sessionId)
  const nowIso = new Date().toISOString()

  const { data, error } = await db
    .from('assistant_clarification_contracts')
    .select('*')
    .eq('user_id', userId)
    .eq('session_id', resolvedSessionId)
    .eq('status', 'pending')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('created_at', { ascending: false })
    .limit(1)

  if (error) throw new Error(error.message)

  const rows = (data ?? []) as ClarificationContractRow[]
  return rows[0] ?? null
}

export async function listPendingClarificationContracts(
  db: DbClient,
  userId: string,
  sessionId?: string | null,
): Promise<ClarificationContractRow[]> {
  const resolvedSessionId = normalizeSessionId(sessionId)
  const nowIso = new Date().toISOString()

  const { data, error } = await db
    .from('assistant_clarification_contracts')
    .select('*')
    .eq('user_id', userId)
    .eq('session_id', resolvedSessionId)
    .eq('status', 'pending')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('created_at', { ascending: false })

  if (error) throw new Error(error.message)
  return (data ?? []) as ClarificationContractRow[]
}

export async function expirePendingClarificationContracts(
  db: DbClient,
  userId: string,
  sessionId?: string | null,
  contractType?: ClarificationContractType,
) {
  const resolvedSessionId = normalizeSessionId(sessionId)
  let query = db
    .from('assistant_clarification_contracts')
    .update({
      status: 'expired' as ClarificationContractStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('session_id', resolvedSessionId)
    .eq('status', 'pending')

  if (contractType) {
    query = query.eq('contract_type', contractType)
  }

  const { error } = await query
  if (error) throw new Error(error.message)
}

export async function createClarificationContract(
  db: DbClient,
  input: {
    userId: string
    sessionId?: string | null
    contractType: ClarificationContractType
    prompt: string
    payload: Record<string, unknown>
    expiresAt?: string | null
    source?: string
  },
) {
  await expirePendingClarificationContracts(db, input.userId, input.sessionId)

  const resolvedSessionId = normalizeSessionId(input.sessionId)
  const { data, error } = await db
    .from('assistant_clarification_contracts')
    .insert({
      user_id: input.userId,
      session_id: resolvedSessionId,
      contract_type: input.contractType,
      status: 'pending',
      prompt: input.prompt,
      payload: input.payload,
      source: input.source ?? 'assistant.schedule',
      expires_at: input.expiresAt ?? null,
    })
    .select('*')
    .single()

  if (error || !data) throw new Error(error?.message ?? 'Failed to create clarification contract')
  return data as ClarificationContractRow
}

export async function resolveClarificationContract(
  db: DbClient,
  id: string,
  resolution: Record<string, unknown>,
) {
  const nowIso = new Date().toISOString()
  const { data, error } = await db
    .from('assistant_clarification_contracts')
    .update({
      status: 'resolved' as ClarificationContractStatus,
      resolution,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', id)
    .select('*')
    .single()

  if (error || !data) throw new Error(error?.message ?? 'Failed to resolve clarification contract')
  return data as ClarificationContractRow
}
