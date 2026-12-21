import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { creditsLive, creditUsage, setCreditCap } from '@/lib/credits/live'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function ownerSession() {
  const { data: { user }, error } = await (await createClient()).auth.getUser()
  if (error || !user) return null
  const live = creditsLive(user.id)
  return { id: user.id, live, visible: live || await resolveFreshBillingTier(user.id) === 'dev' }
}

export async function GET() {
  try {
    const owner = await ownerSession()
    if (!owner) return reply(null, 401)
    if (!owner.visible) return reply(null)
    const usage = await creditUsage(owner.id)
    if (!owner.live && !usage.unlimited) return reply(null)
    return reply({ ...usage, live: owner.live })
  } catch {
    return reply({ error: 'Credits unavailable' }, 503)
  }
}

const capChange = z.object({
  keyId: z.string().uuid(),
  cap: z.number().int().min(0).max(2147483647),
}).strict()

export async function PATCH(request: Request) {
  try {
    const owner = await ownerSession()
    if (!owner) return reply(null, 401)
    if (!owner.visible) return reply(null, 404)
    const parsed = capChange.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'Invalid key or monthly cap' }, 400)
    const { keyId, cap } = parsed.data
    return await setCreditCap(owner.id, keyId, cap) ? reply({ cap }) : reply(null, 404)
  } catch {
    return reply({ error: 'Cap update unavailable' }, 503)
  }
}
