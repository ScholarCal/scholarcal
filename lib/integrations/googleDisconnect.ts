import { revokeGoogleToken, SupabaseGoogleAgentGrantRepository, type GoogleAgentGrantRepository } from './googleMcp/agentGrant'

const ID_BATCH = 200

export type GoogleDisconnectResult = {
  inboxMessagesDeleted: number
  revokedAtGoogle: boolean
}

/**
 * Everything a Google disconnect has to undo (SEC-014).
 *
 * Google's Workspace terms for agent access bar keeping a user's data once
 * they revoke it, so a disconnect now does more than flip the status: it
 * revokes the grants at Google, clears the stored tokens, removes the agent
 * grant, and deletes the Gmail inbox copy ScholarCal synced, including the
 * search index built from it. Calendar events stay, as before.
 *
 * `db` must be a service-role client; every query filters by user id.
 */
export async function disconnectGoogle(
  db: { from(table: string): any },
  userId: string,
  deps: { fetchImpl?: typeof fetch; grants?: GoogleAgentGrantRepository } = {},
): Promise<GoogleDisconnectResult> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const grants = deps.grants ?? new SupabaseGoogleAgentGrantRepository(db)

  const { data: integration, error: lookupError } = await db.from('calendar_integrations')
    .select('access_token,refresh_token')
    .eq('user_id', userId)
    .eq('provider', 'google')
    .maybeSingle()
  if (lookupError) throw new Error('Could not load the Google connection. Retry disconnecting Google.')
  const agentGrant = await grants.find(userId)

  // Revoking the refresh token ends the whole grant; the access token covers
  // a row that only ever stored one.
  await revokeGoogleToken(integration?.refresh_token ?? integration?.access_token, fetchImpl)
  await revokeGoogleToken(agentGrant?.refreshToken ?? agentGrant?.accessToken, fetchImpl)
  await grants.remove(userId)

  const { error: patchError } = await db.from('calendar_integrations')
    .update({
      status: 'revoked', access_token: null, refresh_token: null, token_expires_at: null,
      inbox_sync_cursor: null, last_inbox_sync_at: null,
    })
    .eq('user_id', userId)
    .eq('provider', 'google')
  if (patchError) throw new Error(`google disconnect: ${patchError.message ?? 'database error'}`)

  const inboxMessagesDeleted = await deleteGoogleInboxCopy(db, userId)
  return { inboxMessagesDeleted, revokedAtGoogle: Boolean(integration?.refresh_token || integration?.access_token || agentGrant?.refreshToken || agentGrant?.accessToken) }
}

async function deleteGoogleInboxCopy(db: { from(table: string): any }, userId: string): Promise<number> {
  let deleted = 0
  for (;;) {
    const { data, error } = await db.from('inbox_messages')
      .select('id')
      .eq('user_id', userId)
      .eq('provider', 'google')
      .limit(ID_BATCH)
    if (error) throw new Error(`google inbox purge: ${error.message ?? 'database error'}`)
    const ids = ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
    if (ids.length === 0) return deleted

    // The search index first, so a failure never leaves chunks of mail whose
    // rows are already gone (they could not be found to delete later).
    const { error: chunkError } = await db.from('knowledge_chunks')
      .delete()
      .eq('user_id', userId)
      .eq('source_type', 'email')
      .in('source_id', ids.map((id) => `inbox:${id}`))
    if (chunkError) throw new Error(`google inbox index purge: ${chunkError.message ?? 'database error'}`)

    const { error: deleteError } = await db.from('inbox_messages')
      .delete()
      .eq('user_id', userId)
      .eq('provider', 'google')
      .in('id', ids)
    if (deleteError) throw new Error(`google inbox purge: ${deleteError.message ?? 'database error'}`)
    deleted += ids.length
    if (ids.length < ID_BATCH) return deleted
  }
}
