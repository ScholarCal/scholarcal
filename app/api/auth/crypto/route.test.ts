import { beforeEach, expect, it, vi } from 'vitest'
import { Wallet } from 'ethers'
import { OPTIONS, POST } from './route'

let owner = 'member'
let secret = ''
let records: Record<string, any[]> = {}
const issue = vi.fn(async () => ({ data: { user: { id: 'member' }, properties: { hashed_token: 'otp' } } }))
const rpc = vi.fn(async (_fn: string, args: any) => {
  const rows = records.wallet_accounts
  const index = rows.findIndex((w) => w.user_id === args.p_user && w.id === args.p_wallet)
  if (index >= 0) rows.splice(index, 1)
  return { data: index >= 0 }
})
function from(name: string) {
  const rows = records[name]
  let matches = rows.slice()
  let op = 'read',
    values: any
  const q: any = {
    select: () => q,
    insert: (v: any) => {
      op = 'insert'
      values = v
      return q
    },
    update: (v: any) => {
      op = 'update'
      values = v
      return q
    },
    delete: () => {
      op = 'delete'
      return q
    },
    eq: (k: string, v: any) => {
      matches = matches.filter((r) => r[k] === v)
      return q
    },
    is: (k: string) => {
      matches = matches.filter((r) => r[k] == null)
      return q
    },
    gt: (k: string, v: string) => {
      matches = matches.filter((r) => r[k] > v)
      return q
    },
    lt: (k: string, v: string) => {
      matches = matches.filter((r) => r[k] < v)
      return q
    },
    single: () => q,
    maybeSingle: () => q,
    then: (resolve: any) => {
      if (op === 'insert') {
        if (name === 'wallet_accounts' && rows.some((w) => w.wallet_address === values.wallet_address))
          return resolve({ error: 'duplicate' })
        matches = [{ id: crypto.randomUUID(), ...values }]
        rows.push(...matches)
      }
      if (op === 'update') matches.forEach((r) => Object.assign(r, values))
      if (op === 'delete') matches.forEach((r) => rows.splice(rows.indexOf(r), 1))
      resolve({ data: matches[0] })
    },
  }
  return q
}
vi.mock('next/headers', () => ({
  cookies: () => ({
    get: () => ({ value: secret }),
    set: (_: string, v: string) => {
      secret = v
    },
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: () => ({ data: { user: owner ? { id: owner } : null } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from,
    rpc,
    auth: {
      admin: {
        getUserById: () => ({ data: { user: { email: 'owner@example.org', email_confirmed_at: 'today' } } }),
        generateLink: issue,
      },
    },
  }),
}))
const origin = 'https://scholarcal.com'
const wallet = Wallet.createRandom()
const post = (body: object, source = origin) =>
  POST(
    new Request(origin + '/api/auth/crypto', {
      method: 'POST',
      headers: { origin: source },
      body: JSON.stringify(body),
    })
  )
beforeEach(() => {
  owner = 'member'
  records = { wallet_accounts: [], wallet_challenges: [] }
  vi.clearAllMocks()
})
async function signed(link: boolean) {
  const { ticket } = await (await post({ action: 'begin', chain: 'ethereum', link })).json()
  const { message } = await (
    await post({ action: 'challenge', address: wallet.address, chainId: 1, ticket })
  ).json()
  const proof = { action: 'verify', ticket, message, signature: await wallet.signMessage(message) }
  const { receipt } = await (await post(proof)).json()
  expect(receipt).toBeTruthy()
  expect((await post(proof)).status).toBe(401)
  return { action: 'finish', ticket, receipt }
}
it('links only once, signs into the mapped account and consumes the desktop receipt once', async () => {
  expect((await post(await signed(true))).status).toBe(200)
  expect(issue).not.toHaveBeenCalled()
  owner = 'other'
  expect((await post(await signed(true))).status).toBe(409)
  const finish = await signed(false)
  const original = secret
  secret = 'wrong'
  expect((await post(finish)).status).toBe(401)
  secret = original
  expect(await (await post(finish)).json()).toEqual({ token_hash: 'otp' })
  expect(issue).toHaveBeenCalledWith({ type: 'magiclink', email: 'owner@example.org' })
  expect((await post(finish)).status).toBe(401)
  expect(issue).toHaveBeenCalledTimes(1)
  const id = records.wallet_accounts[0].id
  expect((await post({ action: 'unlink', id })).status).toBe(409)
  owner = 'member'
  expect((await post({ action: 'unlink', id })).status).toBe(200)
  expect(records.wallet_accounts).toHaveLength(0)
})
it('rejects foreign origins, stale tickets and changed link sessions', async () => {
  expect((await post({ action: 'begin' }, 'https://example.org')).status).toBe(401)
  const finish = await signed(true)
  owner = 'other'
  expect((await post(finish)).status).toBe(401)
  const expired = await signed(false)
  records.wallet_challenges[0].expires = '2000'
  expect((await post(expired)).status).toBe(401)
  expect(records.wallet_accounts).toHaveLength(0)
})

const app = 'capacitor://localhost'
it('TC-WAL-003-01: the iPhone app signs in with the secret it holds, never a cookie or a link', async () => {
  const preflight = await OPTIONS(new Request(origin + '/api/auth/crypto', { method: 'OPTIONS', headers: { origin: app } }))
  expect(preflight.headers.get('access-control-allow-origin')).toBe(app)
  expect((await OPTIONS(new Request(origin + '/api/auth/crypto', { method: 'OPTIONS', headers: { origin: 'https://example.org' } }))).headers.get('access-control-allow-origin')).toBeNull()
  records.wallet_accounts.push({ id: 'w1', user_id: 'member', chain: 'ethereum', wallet_address: wallet.address.toLowerCase() })
  const begun = await post({ action: 'begin', chain: 'ethereum', link: false }, app)
  expect(begun.headers.get('access-control-allow-origin')).toBe(app)
  const { ticket, secret: held } = await begun.json()
  expect(held).toMatch(/^[0-9a-f-]{36}$/)
  const { message } = await (await post({ action: 'challenge', address: wallet.address, chainId: 1, ticket }, app)).json()
  const { receipt } = await (await post({ action: 'verify', ticket, message, signature: await wallet.signMessage(message) }, app)).json()
  secret = 'cookie-is-ignored'
  expect((await post({ action: 'finish', ticket, receipt }, app)).status).toBe(401)
  expect((await post({ action: 'finish', ticket, receipt, secret: crypto.randomUUID() }, app)).status).toBe(401)
  expect(await (await post({ action: 'finish', ticket, receipt, secret: held }, app)).json()).toEqual({ token_hash: 'otp' })
  expect((await post({ action: 'finish', ticket, receipt, secret: held }, app)).status).toBe(401)
  expect((await post({ action: 'begin', chain: 'solana', link: true }, app)).status).toBe(401)
  expect((await post({ action: 'unlink', id: crypto.randomUUID() }, app)).status).toBe(401)
  // A web page still gets no secret in the body.
  expect(await (await post({ action: 'begin', chain: 'solana', link: false })).json()).not.toHaveProperty('secret')
})
