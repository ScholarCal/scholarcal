import { z } from 'zod'
import { validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { createAdminClient } from '@/lib/supabase/admin'
import { workerAllowed } from '@/lib/support/policy'
import { policy, safeOutput } from '@/lib/marketing/policy'
import { Threads } from '@/lib/marketing/threads'
import { cited } from '@/lib/marketing/product'

const id = z.string().uuid()
const command = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('search_scholarcal_product'), query: z.string().trim().min(1).max(500) })
    .strict(),
  z.object({ action: z.literal('list_live_escalations') }).strict(),
  z.object({ action: z.literal('claim_live_escalation'), id }).strict(),
  z
    .object({
      action: z.literal('post_live_message'),
      id,
      lease: id,
      text: z.string().trim().max(1500).refine(safeOutput),
      query: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({ action: z.literal('release_live_escalation'), id, lease: id, solved: z.boolean() })
    .strict(),
])
const fail = (status: number) => Response.json({ error: 'Live command unavailable' }, { status })
const ok = (untrusted: unknown) =>
  Response.json({ policy, untrusted }, { headers: { 'Cache-Control': 'private, no-store' } })
export async function POST(req: Request) {
  const parsed = command.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return fail(400)
  const cmd = parsed.data
  try {
    const db = createAdminClient()
    const key = await validateApiKeyFromHeader(db, req.headers.get('authorization') ?? '')
    const read = !('id' in cmd)
    if (!key || !workerAllowed(key, process.env.SCHOLARCAL_OWNER_USER_ID, read)) return fail(403)
    const store = new Threads(db)
    if (!(await store.tickets.admit('live:' + key.userId + ':' + cmd.action))) return fail(429)
    if (cmd.action === 'search_scholarcal_product')
      return ok(
        (await store.search.find(cmd.query, await store.version())).map((s, i) => ({
          ...s,
          ref: 'M' + (i + 1),
        })),
      )
    if (cmd.action === 'list_live_escalations') {
      const { data, error } = await db
        .from('site_threads')
        .select('id,state,deadline,messages,holder')
        .in('state', ['claimed', 'waiting'])
        .gt('expires_at', new Date().toISOString())
        .order('deadline')
        .limit(25)
      if (error) throw error
      return ok(data)
    }
    if (cmd.action === 'claim_live_escalation') {
      const t = await store.step(cmd.id, 'claim', { holder: 'owner' })
      return t ? ok({ lease: t.lease, messages: t.messages, deadline: t.deadline }) : fail(409)
    }
    if (cmd.action === 'post_live_message') {
      if (!(await store.step(cmd.id, 'budget', { lease: cmd.lease, tools: 1 }))) return fail(409)
      const answer = cited(cmd.text, await store.search.find(cmd.query, await store.version()))
      if (!answer) return fail(422)
      const t = await store.step(cmd.id, 'reply', {
        lease: cmd.lease,
        entry: { role: 'agent', ...answer },
      })
      return t ? ok({ deadline: t.deadline }) : fail(409)
    }
    const t = await store.step(cmd.id, cmd.solved ? 'release' : 'ticket', { lease: cmd.lease })
    if (!t) return fail(409)
    if (t.ticket) await store.triage(t)
    return ok({ state: t.state, ticket: t.ticket })
  } catch {
    return fail(503)
  }
}
