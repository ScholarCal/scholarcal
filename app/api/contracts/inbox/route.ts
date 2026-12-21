import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const session = await authenticateRequest(request)
  if (!session || session.authMode === 'api_key') return Response.json({}, { status: 401 })
  const db = createAdminClient()
  const { data, error } = await (db as any).rpc('contract_inbox', { p_user: session.user.id })
  return Response.json(error ? {} : data, {
    status: error ? 503 : 200,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
