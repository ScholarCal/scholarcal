import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findOrCreateWalletUser } from './walletAccounts'

const ADDRESS = '7sPmoyrvB6HkPk3XcYtKvXk4GdrPK4Xh4qMDGNGnPd2t'

function createAdminMock(opts: {
  walletRow?: { user_id: string } | null
  walletRowOnRetry?: { user_id: string } | null
  createUserError?: { message: string } | null
  insertError?: { code?: string; message: string } | null
  listedUsers?: Array<{ id: string; email: string }>
} = {}) {
  let selectCalls = 0
  const maybeSingle = vi.fn(() => {
    selectCalls += 1
    const row = selectCalls === 1 ? opts.walletRow ?? null : opts.walletRowOnRetry ?? opts.walletRow ?? null
    return Promise.resolve({ data: row, error: null })
  })
  const insert = vi.fn(() => Promise.resolve({ error: opts.insertError ?? null }))
  const from = vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
    })),
    insert,
  }))

  const createUser = vi.fn(() =>
    Promise.resolve(
      opts.createUserError
        ? { data: { user: null }, error: opts.createUserError }
        : { data: { user: { id: 'new-user-1' } }, error: null },
    ),
  )
  const listUsers = vi.fn(({ page }: { page: number; perPage: number }) =>
    Promise.resolve({
      data: { users: page === 1 ? opts.listedUsers ?? [] : [] },
      error: null,
    }),
  )

  return {
    admin: { from, auth: { admin: { createUser, listUsers, deleteUser: vi.fn() } } } as any,
    spies: { insert, createUser, listUsers, maybeSingle },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('findOrCreateWalletUser', () => {
  it('TC-WA-01: returns the existing user for a known wallet without creating anything', async () => {
    const { admin, spies } = createAdminMock({ walletRow: { user_id: 'user-42' } })

    const result = await findOrCreateWalletUser(admin, { walletAddress: ADDRESS, chain: 'solana' })

    expect(result).toEqual({ userId: 'user-42', created: false })
    expect(spies.createUser).not.toHaveBeenCalled()
    expect(spies.insert).not.toHaveBeenCalled()
  })

  it('TC-WA-02: creates a user and wallet row for an unknown wallet', async () => {
    const { admin, spies } = createAdminMock({ walletRow: null })

    const result = await findOrCreateWalletUser(admin, { walletAddress: ADDRESS, chain: 'solana' })

    expect(result).toEqual({ userId: 'new-user-1', created: true })
    expect(spies.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: expect.stringMatching(/@wallet\.scholarcal\.com$/),
        user_metadata: expect.objectContaining({ wallet_address: ADDRESS, wallet_chain: 'solana' }),
      }),
    )
    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'new-user-1', wallet_address: ADDRESS, chain: 'solana' }),
    )
  })

  it('TC-WA-03: an unlinked or case-folded mailbox never grants access', async () => {
    const { admin, spies } = createAdminMock({
      createUserError: { message: 'conflict' },
      listedUsers: [{ id: 'legacy-user', email: `${ADDRESS.toLowerCase()}@wallet.scholarcal.com` }],
    })
    await expect(findOrCreateWalletUser(admin, { walletAddress: ADDRESS, chain: 'solana' })).rejects.toThrow()
    expect(spies.listUsers).not.toHaveBeenCalled()
    expect(spies.insert).not.toHaveBeenCalled()
  })

  it('TC-WA-04: on wallet-row insert race, re-reads and returns the winner', async () => {
    const { admin } = createAdminMock({
      walletRow: null,
      walletRowOnRetry: { user_id: 'race-winner' },
      insertError: { code: '23505', message: 'duplicate key value violates unique constraint' },
    })

    const result = await findOrCreateWalletUser(admin, { walletAddress: ADDRESS, chain: 'solana' })

    expect(result.userId).toBe('race-winner')
  })

  it('TC-WA-05: fails loudly when the user cannot be found or created', async () => {
    const { admin } = createAdminMock({
      walletRow: null,
      createUserError: { message: 'already registered' },
      listedUsers: [],
    })

    await expect(
      findOrCreateWalletUser(admin, { walletAddress: ADDRESS, chain: 'solana' }),
    ).rejects.toThrow(/wallet/i)
  })
})

it('WAL-002 serializes last-login checks without granting clients access to auth.users', async () => {
  const { readFileSync } = await import('node:fs')
  const sql = readFileSync('supabase/migrations/20261219150000_wallet_signin.sql', 'utf8')
  expect(sql).toContain("security definer set search_path = ''")
  expect(sql).toContain('from auth.users where id=p_user for update')
  expect(sql).toContain('where user_id=p_user and id<>p_wallet')
  expect(sql).toContain('where user_id=p_user and id=p_wallet')
  expect(sql).toContain('revoke all on function public.unlink_wallet(uuid,uuid) from public, anon, authenticated')
  expect(sql).toContain('grant execute on function public.unlink_wallet(uuid,uuid) to service_role')
})
