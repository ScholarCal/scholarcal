import type { SupabaseClient } from '@supabase/supabase-js'

export type WalletUserResult = {
  userId: string
  created: boolean
}

// Each new identity gets a fresh mailbox. Never restore an unlinked login by
// matching a case-folded email or user-editable auth metadata.
function syntheticWalletEmail(): string {
  return `${crypto.randomUUID()}@wallet.scholarcal.com`
}

async function lookupWalletRow(
  admin: SupabaseClient,
  chain: string,
  walletAddress: string,
): Promise<string | null> {
  const { data, error } = await (admin as any)
    .from('wallet_accounts')
    .select('user_id')
    .eq('chain', chain)
    .eq('wallet_address', walletAddress)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data?.user_id ?? null
}

export async function findOrCreateWalletUser(
  admin: SupabaseClient,
  input: { walletAddress: string; chain: 'ethereum' | 'solana' | string },
): Promise<WalletUserResult> {
  const { walletAddress, chain } = input

  const existingUserId = await lookupWalletRow(admin, chain, walletAddress)
  if (existingUserId) return { userId: existingUserId, created: false }

  const email = syntheticWalletEmail()

  let userId: string | null = null
  let created = false

  const { data: newUser, error: createError } = await admin.auth.admin.createUser({
    email,
    password: crypto.randomUUID() + crypto.randomUUID(),
    email_confirm: true,
    user_metadata: {
      wallet_address: walletAddress,
      wallet_chain: chain,
      auth_method: 'crypto_wallet',
    },
  })

  if (!createError && newUser?.user) {
    userId = newUser.user.id
    created = true
  } else {
    const winner = await lookupWalletRow(admin, chain, walletAddress)
    if (winner) return { userId: winner, created: false }
  }

  if (!userId) {
    throw new Error('Failed to create or locate wallet account user')
  }

  const { error: insertError } = await (admin as any).from('wallet_accounts').insert({
    user_id: userId,
    wallet_address: walletAddress,
    chain,
  })

  if (insertError) {
    // This request created a fresh, unreachable identity. Only discard it
    // on a definite constraint failure, never on an ambiguous transport error.
    if (insertError.code === '23505' && created) await admin.auth.admin.deleteUser(userId)
    // Unique violation → another request linked this wallet first; trust the winner.
    const raceWinner = await lookupWalletRow(admin, chain, walletAddress)
    if (raceWinner) return { userId: raceWinner, created: false }
    throw new Error(insertError.message)
  }

  return { userId, created }
}
