import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelStripeBillingForAccount, isMissingStripeCustomer } from './cancelStripeBilling'

function database(customer: { customer_id: string } | null, error: { message: string } | null = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: customer, error })
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { db: { from }, spies: { from, select, eq, maybeSingle } }
}

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY
})

describe('cancelStripeBillingForAccount', () => {
  it('does nothing when the user has never had a Stripe customer', async () => {
    const { db } = database(null)
    const del = vi.fn()

    await expect(cancelStripeBillingForAccount(db, 'user-1', { customers: { del } })).resolves.toEqual({
      customerId: null,
      canceled: false,
      alreadyMissing: false,
    })
    expect(del).not.toHaveBeenCalled()
  })

  it('deletes the remote customer so all active subscriptions stop', async () => {
    const { db, spies } = database({ customer_id: 'cus_active' })
    const del = vi.fn().mockResolvedValue({ id: 'cus_active', deleted: true })

    await expect(cancelStripeBillingForAccount(db, 'user-1', { customers: { del } })).resolves.toEqual({
      customerId: 'cus_active',
      canceled: true,
      alreadyMissing: false,
    })
    expect(spies.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(del).toHaveBeenCalledWith('cus_active')
  })

  it('treats a previously deleted Stripe customer as a safe retry', async () => {
    const { db } = database({ customer_id: 'cus_deleted' })
    const missing = Object.assign(new Error('No such customer'), { code: 'resource_missing' })
    const del = vi.fn().mockRejectedValue(missing)

    await expect(cancelStripeBillingForAccount(db, 'user-1', { customers: { del } })).resolves.toEqual({
      customerId: 'cus_deleted',
      canceled: false,
      alreadyMissing: true,
    })
    expect(isMissingStripeCustomer(missing)).toBe(true)
  })

  it('fails closed when Stripe cannot confirm cancellation', async () => {
    const { db } = database({ customer_id: 'cus_active' })
    const del = vi.fn().mockRejectedValue(new Error('Stripe unavailable'))

    await expect(cancelStripeBillingForAccount(db, 'user-1', { customers: { del } }))
      .rejects.toThrow('Stripe unavailable')
  })

  it('fails closed when the local customer lookup fails', async () => {
    const { db } = database(null, { message: 'database unavailable' })

    await expect(cancelStripeBillingForAccount(db, 'user-1', { customers: { del: vi.fn() } }))
      .rejects.toThrow('Failed to look up Stripe customer')
  })
})
