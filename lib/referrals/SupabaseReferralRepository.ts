import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReferralRepository } from './ReferralService'

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = '23505'

/**
 * `referral_codes` / `referrals` behind `ReferralRepository`.
 *
 * Needs the service-role client: attribution runs for a user who does not own
 * the referrer's code row, and RLS only lets people read their own rows.
 */
export class SupabaseReferralRepository implements ReferralRepository {
  // The generated Database types predate these tables.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly db: SupabaseClient<any>

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(client: SupabaseClient<any>) {
    this.db = client
  }

  async findCodeForUser(userId: string): Promise<string | null> {
    const { data, error } = await this.db
      .from('referral_codes')
      .select('code')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new Error(`referral_codes lookup failed: ${error.message}`)
    return (data as { code: string } | null)?.code ?? null
  }

  async insertCode(userId: string, code: string): Promise<boolean> {
    const { error } = await this.db.from('referral_codes').insert({ user_id: userId, code })
    if (!error) return true
    if (error.code === UNIQUE_VIOLATION) return false
    throw new Error(`referral_codes insert failed: ${error.message}`)
  }

  async findUserForCode(code: string): Promise<string | null> {
    const { data, error } = await this.db
      .from('referral_codes')
      .select('user_id')
      .eq('code', code)
      .maybeSingle()
    if (error) throw new Error(`referral_codes lookup failed: ${error.message}`)
    return (data as { user_id: string } | null)?.user_id ?? null
  }

  async hasBeenReferred(referredUserId: string): Promise<boolean> {
    const { count, error } = await this.db
      .from('referrals')
      .select('id', { count: 'exact', head: true })
      .eq('referred_user_id', referredUserId)
    if (error) throw new Error(`referrals lookup failed: ${error.message}`)
    return (count ?? 0) > 0
  }

  async insertReferral(referrerUserId: string, referredUserId: string): Promise<boolean> {
    const { error } = await this.db
      .from('referrals')
      .insert({ referrer_user_id: referrerUserId, referred_user_id: referredUserId })
    if (!error) return true
    if (error.code === UNIQUE_VIOLATION) return false
    throw new Error(`referrals insert failed: ${error.message}`)
  }

  async countReferrals(referrerUserId: string): Promise<number> {
    const { count, error } = await this.db
      .from('referrals')
      .select('id', { count: 'exact', head: true })
      .eq('referrer_user_id', referrerUserId)
    if (error) throw new Error(`referrals count failed: ${error.message}`)
    return count ?? 0
  }
}
