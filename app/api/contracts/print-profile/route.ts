import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { printProfile } from '@/lib/contracts/printProfile'

export const dynamic = 'force-dynamic'
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })

// Owner sessions only. The acting user always comes from the session, never the request.
async function owner(request: Request) {
  const session = await authenticateRequest(request)
  return session && session.authMode !== 'api_key' ? session.user.id : null
}

export async function GET(request: Request) {
  const user = await owner(request)
  if (!user) return json({}, 401)
  const { data, error } = await (createAdminClient() as any).rpc('contract_print_profiles', { p_user: user })
  return error ? json({ code: 'CONTRACTS_UNAVAILABLE' }, 503) : json(data)
}

export async function PUT(request: Request) {
  const user = await owner(request)
  if (!user) return json({}, 401)
  const input = printProfile.safeParse(await request.json().catch(() => null))
  if (!input.success) return json({ code: 'INVALID_REQUEST' }, 400)
  const { error } = await (createAdminClient() as any).rpc('contract_print_profile_save', {
    p_user: user,
    p_materials: input.data.materials,
    p_color_days: input.data.color_days,
  })
  return error ? json({ code: 'CONTRACTS_UNAVAILABLE' }, 503) : json(input.data)
}
