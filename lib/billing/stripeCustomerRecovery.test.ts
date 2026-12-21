import { describe, expect, it, vi } from 'vitest'
import { replaceMissingStripeCustomer } from './stripeCustomerRecovery'

function database(error: { message: string } | null = null) {
  const secondEq = vi.fn().mockResolvedValue({ error })
  const firstEq = vi.fn(() => ({ eq: secondEq }))
  const update = vi.fn(() => ({ eq: firstEq }))
  return { db: { from: vi.fn(() => ({ update })) }, spies: { update, firstEq, secondEq } }
}

describe('Stripe customer recovery', () => {
  it('replaces a sandbox/deleted customer mapping and resumes with the live customer', async () => {
    const { db, spies } = database()
    const stripe = {
      customers: {
        create: vi.fn().mockResolvedValue({ id: 'cus_live' }),
        del: vi.fn(),
      },
      subscriptions: {
        list: vi.fn().mockResolvedValue({ data: [] }),
      },
    }

    await expect(replaceMissingStripeCustomer({
      stripe: stripe as any,
      db: db as any,
      userId: 'user-1',
      email: 'person@example.com',
      staleCustomerId: 'cus_test',
      environment: 'production',
    })).resolves.toEqual({ customerId: 'cus_live', subscriptions: { data: [] } })

    expect(stripe.customers.create).toHaveBeenCalledWith(expect.objectContaining({
      metadata: { userId: 'user-1', replacesCustomerId: 'cus_test' },
    }), { idempotencyKey: 'scholarcal-customer-recovery:production:user-1' })
    expect(spies.firstEq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(spies.secondEq).toHaveBeenCalledWith('customer_id', 'cus_test')
    expect(stripe.subscriptions.list).toHaveBeenCalledWith({ customer: 'cus_live', status: 'all', limit: 100 })
  })

  it('deletes the replacement if the local mapping cannot be repaired', async () => {
    const { db } = database({ message: 'write failed' })
    const stripe = {
      customers: {
        create: vi.fn().mockResolvedValue({ id: 'cus_live' }),
        del: vi.fn().mockResolvedValue({ deleted: true }),
      },
      subscriptions: { list: vi.fn() },
    }

    await expect(replaceMissingStripeCustomer({
      stripe: stripe as any,
      db: db as any,
      userId: 'user-1',
      staleCustomerId: 'cus_test',
      environment: 'production',
    })).rejects.toThrow('Could not repair')
    expect(stripe.customers.del).toHaveBeenCalledWith('cus_live')
    expect(stripe.subscriptions.list).not.toHaveBeenCalled()
  })
})
