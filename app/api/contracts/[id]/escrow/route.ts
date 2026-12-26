import { createPublicClient, http, type Hex } from 'viem'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { config, rewardMatches } from '@/lib/contracts/settlement/config'
import { linkedWallets } from '@/lib/contracts/settlement/links'
import { agreement, actions, type Agreement } from '@/lib/contracts/settlement/policy'
import { readEscrow } from '@/lib/contracts/settlement/reader'
import type { EscrowView } from '@/lib/contracts/settlement/view'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }
const uuid = z.string().uuid()
const command = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('reserve'),
      revision: z.number().int().positive(),
      requester: z.string(),
      assignee: z.string(),
    })
    .strict(),
  z
    .object({
      action: z.literal('submitted'),
      reservation: uuid,
      tx: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    })
    .strict(),
  z.object({ action: z.literal('rejected'), reservation: uuid }).strict(),
])
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
const conflict = () => reply({ code: 'REFRESH_ESCROW' }, 409)
const mismatch = () => reply({ status: 'mismatch', actions: [] })

async function handle(req: Request, context: Context, write: boolean) {
  try {
    const session = await authenticateRequest(req)
    if (!session || session.authMode === 'api_key') return reply({}, 401)
    const user = session.user.id
    const id = uuid.parse((await context.params).id)
    if (!config(user)) return reply({}, 404)
    if (write && req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      return reply({}, 415)
    const cmd = write ? command.parse(await req.json().catch(() => null)) : null
    const db = createAdminClient()
    const { data, error } = await (db as any).rpc('contract_read', { p_user: user, p_id: id })
    if (error && error.message !== 'NOT_FOUND') throw error
    const c: Agreement = data
    if (!c || c.id !== id || ![c.sender_user_id, c.recipient_user_id].includes(user)) return reply({}, 404)
    const cfg = config(c.sender_user_id, c.recipient_user_id)
    if (!cfg || !c.versions[c.current_version - 1]?.terms.reward) return reply({}, 404)
    const sender = user === c.sender_user_id
    if (cmd && !sender) return reply({}, 403)
    const signed = agreement(c)
    if (!signed || !rewardMatches(signed.reward, c.contract_request_id, cfg)) return mismatch()
    const { reward, terms, digest } = signed
    const table = () => (db as any).from('contract_escrows')
    const existing = await table().select('*').eq('contract_id', id).maybeSingle()
    if (existing.error) throw existing.error
    const row = existing.data
    if (
      row &&
      (row.chain_id !== 84532 || row.version !== c.current_version || row.terms_hash !== terms.slice(2))
    )
      return mismatch()

    // Preserve a broadcast hash even if a wallet is unlinked or RPC goes offline
    // between signing and this callback. A hash never authorizes a payment.
    if (cmd && cmd.action !== 'reserve') {
      if (!row || row.reservation_id !== cmd.reservation) return conflict()
      if (cmd.action === 'submitted' && row.funding_tx === cmd.tx.toLowerCase()) return reply({ saved: true })
      const query =
        cmd.action === 'submitted' ? table().update({ funding_tx: cmd.tx.toLowerCase() }) : table().delete()
      const saved = await query
        .eq('contract_id', id)
        .eq('reservation_id', cmd.reservation)
        .is('funding_tx', null)
        .select('contract_id')
        .maybeSingle()
      if (saved.error || !saved.data) return conflict()
      return reply({ saved: true })
    }

    const wallets = await linkedWallets(db, c.sender_user_id, c.recipient_user_id)
    if (!wallets) return reply({ status: 'wallets_required', actions: [] })
    const { requester, assignee } = wallets
    if (
      assignee === cfg.board ||
      requester === cfg.board ||
      (row && (row.requester !== requester || row.assignee !== assignee))
    )
      return mismatch()
    if (row && !row.funding_tx)
      return cmd
        ? conflict()
        : reply({ status: 'pending', actions: [], reservation: sender ? row.reservation_id : undefined })

    const client = createPublicClient({
      transport: http(cfg.rpc, { retryCount: 0, timeout: 8000 }),
      cacheTime: 0,
    })
    const expected = { board: cfg.board, token: cfg.token, terms, digest, requester, assignee }
    const chain = await readEscrow(client, {
      ...expected,
      amount: BigInt(reward.amount),
      tx: (row?.funding_tx ?? null) as Hex | null,
    })
    const allowed = actions(c, user, chain, !!digest)
    if (cmd) {
      if (
        !allowed.includes('fund') ||
        cmd.revision !== c.revision ||
        cmd.requester !== requester ||
        cmd.assignee !== assignee
      )
        return conflict()
      const reservation_id = crypto.randomUUID()
      // A unique contract row serializes concurrent wallets. Only a finalized
      // revert may supersede a broadcast, with a compare-and-set on its hash.
      const query = row
        ? table()
            .update({ reservation_id, funding_tx: null })
            .eq('contract_id', id)
            .eq('funding_tx', row.funding_tx)
        : table().insert({
            contract_id: id,
            version: c.current_version,
            terms_hash: terms.slice(2),
            requester,
            assignee,
            reservation_id,
          })
      const reserved = await query.select('reservation_id').maybeSingle()
      if (reserved.error || !reserved.data) return conflict()
      return reply({ reservation: reservation_id })
    }
    const view: EscrowView = {
      ...chain,
      actions: allowed,
      fundingTx: row?.funding_tx,
      input: allowed.length
        ? {
            ...expected,
            amount: reward.amount,
            account: sender ? requester : assignee,
            claimed: chain.claimed,
            received: chain.received,
            jobId: chain.jobId,
          }
        : undefined,
    }
    return reply(view)
  } catch (e) {
    if (e instanceof Error && e.message === 'WRONG_CHAIN') return mismatch()
    if (e instanceof z.ZodError) return reply({}, 400)
    // Provider errors can contain credentials embedded in the private RPC URL.
    return reply({ code: 'ESCROW_UNAVAILABLE' }, 503)
  }
}

export const GET = (req: Request, context: Context) => handle(req, context, false)
export const POST = (req: Request, context: Context) => handle(req, context, true)
