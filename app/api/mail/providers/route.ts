import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  hasGmailScope,
  hasGmailDraftScope,
  hasMicrosoftMailScope,
  hasMicrosoftDraftScope,
} from '@/lib/integrations/scopeCheck'

export const dynamic = 'force-dynamic'

/**
 * Which mail providers the signed-in user can actually use, so the chat email
 * cards only offer the connected accounts (with the right scope) instead of
 * hardcoding both Gmail and Outlook.
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data: rows } = await supabase
    .from('calendar_integrations')
    .select('provider, scopes')
    .eq('user_id', user.id)
    .in('provider', ['google', 'microsoft'])

  const googleRow = rows?.find((r) => r.provider === 'google')
  const microsoftRow = rows?.find((r) => r.provider === 'microsoft')
  const googleScopes = (googleRow?.scopes ?? null) as string[] | null
  const microsoftScopes = (microsoftRow?.scopes ?? null) as string[] | null

  return NextResponse.json({
    google: {
      connected: Boolean(googleRow),
      canSend: hasGmailScope(googleScopes),
      canDraft: hasGmailDraftScope(googleScopes),
    },
    microsoft: {
      connected: Boolean(microsoftRow),
      canSend: hasMicrosoftMailScope(microsoftScopes),
      canDraft: hasMicrosoftDraftScope(microsoftScopes),
    },
  })
}
