import { NextResponse } from 'next/server'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { deviceError, noStore } from '../shared'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

async function ownerId() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  return error || !user?.id ? null : user.id
}

/** Rename a machine ("Legion"). */
export async function PATCH(request: Request, context: Context) {
  const userId = await ownerId()
  if (!userId) return NextResponse.json({ error: 'Sign in to rename your machines.' }, { status: 401 })
  const { id } = await context.params
  const body = await request.json().catch(() => null) as { name?: unknown } | null
  try {
    const result = await createDeviceRegistry(createAdminClient() as any).rename(userId, id, body?.name, new Date())
    return result.ok ? NextResponse.json({ device: result.value }, { headers: noStore }) : deviceError(result)
  } catch {
    return NextResponse.json({ error: 'Could not rename this machine. Try again shortly.' }, { status: 503 })
  }
}

/** Remove a machine: every chat on it loses access at once. */
export async function DELETE(_request: Request, context: Context) {
  const userId = await ownerId()
  if (!userId) return NextResponse.json({ error: 'Sign in to remove your machines.' }, { status: 401 })
  const { id } = await context.params
  try {
    const result = await createDeviceRegistry(createAdminClient() as any).remove(userId, id, new Date())
    return result.ok ? NextResponse.json(result.value, { headers: noStore }) : deviceError(result)
  } catch {
    return NextResponse.json({ error: 'Could not remove this machine. Try again shortly.' }, { status: 503 })
  }
}
