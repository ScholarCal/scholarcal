import type { SupabaseClient } from '@supabase/supabase-js'
import { address, config, rewardMatches } from './config'
import type { Reward } from './reward'

// Do not guess which account to pay if an owner linked several wallets.
export async function linkedWallets(db: SupabaseClient, sender: string, recipient: string) {
  const { data, error } = await db
    .from('wallet_accounts')
    .select('user_id,wallet_address')
    .eq('chain', 'ethereum')
    .in('user_id', [sender, recipient])
  if (error) throw new Error('Wallet lookup failed')
  function single(owner: string) {
    const matches = data?.filter((row) => row.user_id === owner)
    return matches?.length === 1 ? matches[0].wallet_address?.toLowerCase() : undefined
  }
  const requester = single(sender),
    assignee = single(recipient)
  if (!address(requester) || !address(assignee) || requester === assignee) return null
  return { requester, assignee }
}

export async function eligibility(
  db: SupabaseClient,
  sender: string,
  recipient: string,
  request: string,
  reward: Reward
) {
  if (!rewardMatches(reward, request, config(sender, recipient))) return 'disabled'
  return (await linkedWallets(db, sender, recipient)) ? 'ready' : 'wallets_required'
}
