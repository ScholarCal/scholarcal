import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { cancelStripeBillingForAccount } from '@/lib/billing/cancelStripeBilling'

export const dynamic = 'force-dynamic'

const deleteAccountSchema = z.object({
  confirmation: z.literal('DELETE'),
}).strict()

/** Permanently delete the authenticated user and all ScholarCal-owned data. */
export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = deleteAccountSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({
      error: 'Type DELETE to permanently delete your account',
      code: 'CONFIRMATION_REQUIRED',
    }, { status: 400 })
  }

  const admin = createAdminClient()
  try {
    // External billing must stop before its local customer/subscription mapping
    // is removed. If Stripe cannot confirm deletion, retain the ScholarCal
    // account so support can retry without losing the billing identifier.
    await cancelStripeBillingForAccount(admin as any, auth.user.id)
  } catch (error) {
    console.error('[account deletion] Stripe cancellation failed', {
      userId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({
      error: 'We could not cancel billing, so your account was not deleted. Please try again.',
      code: 'BILLING_CANCELLATION_FAILED',
    }, { status: 502 })
  }

  const { error } = await (admin as any).rpc('delete_user_account', {
    p_user_id: auth.user.id,
  })
  if (error) {
    console.error('[account deletion] failed', { userId: auth.user.id, error: error.message })
    return NextResponse.json({ error: 'Account deletion failed', code: 'ACCOUNT_DELETE_FAILED' }, { status: 500 })
  }

  // Cookie sessions are cleared when possible; bearer sessions become invalid
  // immediately because the underlying Auth user no longer exists.
  if (auth.authMode === 'cookie') {
    await auth.supabase.auth.signOut().catch(() => null)
  }

  return NextResponse.json({ success: true, code: 'ACCOUNT_DELETED' })
}
