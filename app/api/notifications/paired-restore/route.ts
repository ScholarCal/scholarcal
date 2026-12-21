import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { confirmPairedRestore } from '@/lib/a2a/pairedMove'

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return new Response(null, { status: 401 })
  const result = z.object({ task: z.string().min(1), clashKey: z.string().min(1) })
    .safeParse(await request.json().catch(() => null))
  if (!result.success) return new Response(null, { status: 400 })
  try {
    await confirmPairedRestore(createAdminClient(), auth.user.id, result.data.task, result.data.clashKey)
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 409 })
  }
}
