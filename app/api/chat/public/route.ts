import { watchForm } from '@/lib/honeyTraps/server'
import { after, NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { Threads, browser, hash } from '@/lib/marketing/threads'
import { SupportAgent } from '@/lib/marketing/agent'
import { smallTalk } from '@/lib/marketing/shared'

export const maxDuration = 120
const input = z.union([
  z.object({ read: z.literal(true) }).strict(),
  z
    .object({ text: z.string().trim().min(1).max(1000), email: z.string().email().max(254).optional() })
    .strict(),
])
const fail = (status: number) => NextResponse.json({ error: 'Chat unavailable. Try again.' }, { status })
export async function POST(req: NextRequest) {
  if (req.headers.get('origin') !== req.nextUrl.origin || req.headers.get('x-site-chat') !== '1')
    return fail(403)
  if (Number(req.headers.get('content-length')) > 8192) return fail(413)
  const body = input.safeParse(await req.json().catch(() => null))
  if (!body.success) return fail(400)
  const started = Date.now()
  try {
    const {
      data: { user },
    } = await (await createClient()).auth.getUser()
    const visitor = browser(req.cookies.get('sc-support')?.value)
    const store = new Threads(createAdminClient())
    const headers = { 'Cache-Control': 'private, no-store' }
    const respond = (r: NextResponse) => {
      if (visitor.fresh)
        r.cookies.set('sc-support', visitor.value, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge: 2592000,
        })
      return r
    }
    const write = 'text' in body.data
    if (write) {
      if (!user) watchForm(req, '/chat')
      const ip = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]
      if (
        !(await store.tickets.admit('chat:' + (user?.id ?? visitor.digest))) ||
        (!user && ip && !(await store.tickets.admit('chat-ip:' + hash(ip))))
      )
        return fail(429)
    }
    const thread = await store.expire(await store.open(user?.id ?? null, visitor.digest))
    if (!('text' in body.data)) return respond(NextResponse.json(await store.view(thread), { headers }))
    const turn = await store.step(thread.id, 'turn', body.data)
    if (!turn) return fail(409)
    const text = body.data.text
    let disconnected = false
    let handoff: (() => Promise<void>) | undefined
    let complete!: () => void
    const written = new Promise<void>((resolve) => {
      complete = resolve
    })
    after(async () => {
      await written
      await handoff?.()
    })
    const stream = new ReadableStream({
      cancel() {
        disconnected = true
      },
      async start(controller) {
        const send = (item: unknown) => {
          if (!disconnected) controller.enqueue(new TextEncoder().encode(JSON.stringify(item) + '\n'))
        }
        let emitted = false
        const emit = (token: string) => {
          if (!emitted) console.info('site.first', { id: turn.id, ms: Date.now() - started })
          emitted = true
          send({ token })
        }
        try {
          let saved = turn
          if (turn.state === 'thinking') {
            const version = smallTalk(text) ? 'greeting' : await store.version()
            const agent = new SupportAgent(store, turn, version)
            const answer = await agent.fast(text, emit).catch(() => null)
            if (answer && !emitted) emit(answer.text)
            const next = await store.step(turn.id, answer ? 'finish' : 'escalate', {
              lease: turn.lease,
              entry: answer,
            })
            if (!next) throw Error('Lease ended')
            saved = next
            if (!answer)
              handoff = async () => {
                await Promise.allSettled([
                  store.notify(turn.id),
                  ...(process.env.OPENAI_API_KEY ? [agent.live()] : []),
                ])
                await store.recover(next)
              }
          }
          const view = await store.view(saved)
          send({ view })
          console.info('site.answer', { id: turn.id, ms: Date.now() - started })
        } catch {
          send({ error: true })
        } finally {
          complete()
          if (!disconnected) controller.close()
        }
      },
    })
    return respond(
      new NextResponse(stream, {
        headers: { ...headers, 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' },
      }),
    )
  } catch {
    return fail(503)
  }
}
