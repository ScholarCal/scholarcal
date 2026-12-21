import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

type IntegrationSummary = {
  provider?: unknown
  status?: unknown
  last_sync_at?: unknown
}

function integrationForRow(value: unknown): IntegrationSummary {
  if (Array.isArray(value)) return (value[0] ?? {}) as IntegrationSummary
  if (value && typeof value === 'object') return value as IntegrationSummary
  return {}
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any)
    .from('external_calendars')
    .select(`
      id,
      connection_id,
      external_id,
      context_code,
      name,
      color,
      is_primary,
      is_read_only,
      sync_enabled,
      is_write_default,
      use_for_availability,
      calendar_integrations!inner(provider,status,last_sync_at)
    `)
    .eq('user_id', user.id as never)
    .order('name', { ascending: true })

  if (error) {
    return NextResponse.json({ error: 'Failed to load calendars', detail: error.message }, { status: 500 })
  }

  const calendars = (data ?? []).map((row: Record<string, unknown>) => {
    const integration = integrationForRow(row.calendar_integrations)
    const provider = typeof integration.provider === 'string' ? integration.provider : 'unknown'
    const connectionStatus = typeof integration.status === 'string' ? integration.status : 'unknown'
    const isReadOnly = row.is_read_only === true
    const providerSupportsWrite = provider === 'google' || provider === 'microsoft' || provider === 'caldav'

    return {
      id: row.id,
      connectionId: row.connection_id,
      externalId: row.external_id,
      contextCode: row.context_code ?? null,
      name: row.name,
      color: row.color ?? null,
      provider,
      isPrimary: row.is_primary === true,
      isReadOnly,
      writable: providerSupportsWrite && !isReadOnly && connectionStatus === 'active',
      syncEnabled: row.sync_enabled !== false,
      isWriteDefault: row.is_write_default === true,
      useForAvailability: row.use_for_availability !== false,
      connectionStatus,
      lastSyncAt: integration.last_sync_at ?? null,
    }
  })

  return NextResponse.json({ calendars })
}
