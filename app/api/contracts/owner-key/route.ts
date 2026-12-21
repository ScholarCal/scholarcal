import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyBytes } from '@/lib/claw/keys'

const registration = z
  .object({
    key_id: z.string().uuid(),
    public_key: z.string().regex(/^[\w-]{43}$/),
    registration: z.string().regex(/^[\w-]{86}$/),
  })
  .strict()
export async function POST(request: Request) {
  const session = await authenticateRequest(request)
  if (!session || session.authMode === 'api_key') return Response.json({}, { status: 401 })
  const input = registration.safeParse(await request.json().catch(() => null))
  if (!input.success) return Response.json({}, { status: 400 })
  const { key_id, public_key, registration: proof } = input.data
  const user = session.user.id
  const bytes = new TextEncoder().encode(['SCHOLARCAL-OWNER-KEY-V1', user, key_id, public_key].join('\n'))
  if (!verifyBytes(bytes, proof, public_key)) return Response.json({}, { status: 403 })
  const db = createAdminClient()
  const { data, error } = await (db as any).rpc('contract_register_iphone', {
    p_user: user,
    p_key: key_id,
    p_public: public_key,
  })
  if (error || data !== true) return Response.json({}, { status: error ? 503 : 409 })
  return Response.json({ key_id })
}
