/**
 * Session-side helpers for the Claw pairing UI. ScholarCal is the registry +
 * proxy, so it can provision a user's platform agent and issue/confirm
 * pairing tickets directly (server-signed with the registry key) without the
 * AIT+PoP dance the external-agent endpoints require.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { generateClawKeypair } from './keys'
import { mintDid } from './ait'

export type PlatformAgent = {
  id: string
  did: string
  ownerDid: string
  name: string
}

/**
 * Get the user's platform agent, provisioning one (with a custodied keypair)
 * on first use. `db` is a session client (RLS: user owns their identities);
 * `serviceDb` writes the secret (service-role-only table).
 */
export async function getOrProvisionPlatformAgent(input: {
  db: SupabaseClient
  serviceDb: SupabaseClient
  userId: string
  displayName: string
  config: { host: string }
}): Promise<PlatformAgent> {
  const { db, serviceDb, userId, displayName, config } = input

  const { data: existing } = await (db as any)
    .from('claw_agent_identities')
    .select('id, did, owner_did, name')
    .eq('user_id', userId)
    .eq('kind', 'platform')
    .eq('status', 'active')
    .limit(1)

  if (existing?.[0]) {
    const row = existing[0]
    return { id: row.id, did: row.did, ownerDid: row.owner_did, name: row.name }
  }

  // Reuse the user's owner DID across agents if they already have one.
  const { data: anyIdentity } = await (db as any)
    .from('claw_agent_identities')
    .select('owner_did')
    .eq('user_id', userId)
    .limit(1)
  const ownerDid = anyIdentity?.[0]?.owner_did ?? mintDid(config.host)
  const agentDid = mintDid(config.host)
  const keypair = generateClawKeypair()

  const { data: identity, error } = await (db as any)
    .from('claw_agent_identities')
    .insert({
      user_id: userId,
      did: agentDid,
      owner_did: ownerDid,
      name: displayName || 'My ScholarCal Agent',
      framework: 'scholarcal',
      public_key: keypair.publicKey,
      kind: 'platform',
    })
    .select('id, did, owner_did, name')
    .single()

  if (error || !identity) {
    throw new Error(error?.message ?? 'Failed to provision agent')
  }

  const { error: secretError } = await (serviceDb as any)
    .from('claw_agent_secrets')
    .insert({ identity_id: identity.id, private_key: keypair.privateKey })
  if (secretError) throw new Error('Failed to store agent key')

  return { id: identity.id, did: identity.did, ownerDid: identity.owner_did, name: identity.name }
}
