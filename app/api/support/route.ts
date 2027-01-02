import { watchForm } from '@/lib/honeyTraps/server'
import { randomBytes, createHash } from 'node:crypto'
import { after, type NextRequest, NextResponse } from 'next/server'
import { isAiAllowed } from '@/lib/privacy/aiConsent'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { feedback, validImage } from '@/lib/support/policy'
import { TicketService } from '@/lib/support/service'
import manifest from '@/package.json'

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })
const cookie = 'sc-support'
const lifetimeSeconds = 30 * 86400
export async function POST(request: NextRequest) {
  if (
    request.headers.get('origin') !== request.nextUrl.origin ||
    request.headers.get('x-support') !== '1'
  )
    return fail('Forbidden', 403)
  const size = Number(request.headers.get('content-length'))
  if (!size || size > 2150000) return fail('Use a screenshot under 2 MiB.', 413)
  const form = await request.formData().catch(() => null)
  const input = feedback.safeParse(
    Object.fromEntries(
      [...(form?.entries() ?? [])]
        .filter(([k]) => k !== 'image')
        .map(([k, v]) => [k, k === 'queue' ? v === 'true' : k === 'offset' ? Number(v) : v])
    )
  )
  if (!input.success) return fail('Check your feedback and try again.')
  const data = input.data
  const file = form?.get('image')
  let image
  if (file) {
    if (!(file instanceof File) || data.action !== 'create' || data.kind !== 'bug')
      return fail('Invalid screenshot.')
    image = { bytes: Buffer.from(await file.arrayBuffer()), type: file.type }
    if (!validImage(image.bytes, image.type)) return fail('Use a PNG or JPEG under 2 MiB.')
  }
  try {
    const {
      data: { user },
    } = await (await createClient()).auth.getUser()
    const secret = request.cookies.get(cookie)?.value
    // Bind issuance time into the stored digest so replaying an expired
    // cookie or changing its timestamp cannot restore the old identity.
    const now = Date.now()
    const issued = Number(secret?.split('.')[0])
    const fresh =
      !secret ||
      !/^\d{13}\.[a-f0-9]{64}$/.test(secret) ||
      issued > now ||
      now - issued >= lifetimeSeconds * 1000
    const browser = fresh ? now + '.' + randomBytes(32).toString('hex') : secret
    const hash = (s: string) => createHash('sha256').update(s).digest('hex')
    const actor = user?.id ?? hash(browser)
    const owner = user ? { user_id: user.id } : { visitor_hash: actor }
    const service = new TicketService(createAdminClient())
    const respond = (value: object) => {
      const response = NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } })
      if (!user && fresh)
        response.cookies.set(cookie, browser, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: lifetimeSeconds,
        })
      return response
    }
    if (data.action === 'read') {
      const dev =
        !!user &&
        user.id === process.env.SCHOLARCAL_OWNER_USER_ID &&
        (await resolveFreshBillingTier(user.id)) === 'dev'
      if (data.queue && !dev) return fail('Forbidden', 403)
      const scope = data.queue ? null : owner
      const result = data.ref
        ? { ticket: await service.get(scope, data.ref) }
        : { tickets: await service.list(scope, data) }
      return respond({ ...result, dev, signedIn: !!user })
    }
    if (!user) watchForm(request, '/help')
    const ip = request.headers.get('x-real-ip')
    if (!(await service.admit(actor)) || (!user && ip && !(await service.admit('ip:' + hash(ip)))))
      return fail('Too many reports. Try again later.', 429)
    const creating = data.action === 'create'
    const body = creating && data.steps ? data.body + '\n\nSteps to reproduce\n' + data.steps : data.body
    const ref = await service.post(
      creating
        ? {
            ...owner,
            kind: data.kind,
            source: user ? 'app' : 'site_chat',
            email: data.email,
            subject: data.body.split('\n')[0].slice(0, 120),
            diagnostics:
              data.kind === 'bug'
                ? {
                    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? manifest.version,
                    route: data.route,
                    browser: request.headers.get('user-agent')?.slice(0, 300),
                  }
                : undefined,
          }
        : owner,
      creating ? null : data.ref,
      body,
      image
    )
    if (!ref) return fail('Ticket unavailable or closed.', 404)
    if (creating)
      after(async () => {
        // SEC-018: the triage draft is written by an AI company; a person still reads the ticket.
        if (user && !(await isAiAllowed(user.id))) return
        await service.triage(ref, body).catch(() => console.warn('Support triage unavailable', ref))
      })
    return respond({ ref })
  } catch {
    return fail('Feedback is temporarily unavailable. Please retry.', 503)
  }
}
