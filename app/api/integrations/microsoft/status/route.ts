import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ connected: false }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data: connection } = await supabase
    .from('calendar_integrations')
    .select('id, status, last_sync_at, token_expires_at, provider_metadata')
    .eq('user_id', user.id)
    .eq('provider', 'microsoft')
    .maybeSingle()

  if (!connection) {
    return NextResponse.json({ connected: false })
  }

  const metadata = (connection.provider_metadata ?? {}) as Record<string, unknown>
  const tenantId = (metadata.tenantId as string | undefined) ?? null

  return NextResponse.json({
    connected: true,
    status: connection.status,
    lastSyncAt: connection.last_sync_at ?? null,
    tokenExpiresAt: connection.token_expires_at,
    email: (metadata.email as string | undefined) ?? null,
    displayName: (metadata.displayName as string | undefined) ?? null,
    tenantId,
    isPersonalAccount: tenantId === '9188040d-6c67-4c5b-b112-36a304b66dad',
  })
}

export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { error } = await supabase
    .from('calendar_integrations')
    .delete()
    .eq('user_id', user.id)
    .eq('provider', 'microsoft')

  if (error) {
    return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 })
  }

  return NextResponse.json({ disconnected: true })
}
