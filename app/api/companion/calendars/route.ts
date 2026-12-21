import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canUseDesktopCompanion } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { listCompanionCalendars, normalizeHidden, readHiddenCalendars } from '@/lib/companion/calendars'
import { saveUserSettingColumns } from '@/lib/settings/saveSettingColumns'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

async function gate(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return { response: NextResponse.json({ error: 'Authentication required' }, { status: 401, headers }) }
  let tier: string
  try { tier = await resolveFreshBillingTier(auth.user.id) } catch {
    return { response: NextResponse.json({ error: 'Could not confirm your plan.' }, { status: 503, headers }) }
  }
  if (!canUseDesktopCompanion(tier)) return { response: NextResponse.json({ error: 'Upgrade required', code: 'UPGRADE_REQUIRED' }, { status: 403, headers }) }
  return { auth }
}

/** GET /api/companion/calendars (CMP-014): the calendars the companion can show and the unticked ones (null = none). */
export async function GET(request: Request) {
  const { auth, response } = await gate(request)
  if (!auth) return response
  const db = auth.supabase as any
  const [calendars, hidden] = await Promise.all([listCompanionCalendars(db, auth.user.id), readHiddenCalendars(db, auth.user.id)])
  return NextResponse.json({ calendars, hidden }, { headers })
}

/** PUT { hidden: string[] | null } saves the unticked calendars on the user's settings row (created with defaults when missing). */
export async function PUT(request: Request) {
  const { auth, response } = await gate(request)
  if (!auth) return response
  const body = await request.json().catch(() => null)
  const hidden = normalizeHidden((body as { hidden?: unknown } | null)?.hidden)
  if (hidden === undefined) return NextResponse.json({ error: 'Validation failed' }, { status: 400, headers })
  const { error } = await saveUserSettingColumns(auth.supabase, auth.user.id, { companion_hidden_calendar_ids: hidden })
  if (error) {
    // The column arrives with migration 20261120025416; until then nothing is saved.
    const pending = /companion_hidden_calendar_ids/.test(error.message ?? '') || error.code === '42703' || error.code === 'PGRST204'
    return NextResponse.json({ error: pending ? 'Calendar selection is not available yet.' : 'Could not save.', code: pending ? 'MIGRATION_PENDING' : undefined }, { status: 503, headers })
  }
  return NextResponse.json({ hidden }, { headers })
}
