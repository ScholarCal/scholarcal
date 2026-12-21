import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * GET — List discoverable agents (public_profile = true).
 */
export async function GET(request: Request) {
  const supabase = await createClient()

  const url = new URL(request.url)
  const capability = url.searchParams.get('capability')
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 100)

  let query = (supabase as any)
    .from('agent_profiles')
    .select('id, display_name, agent_type, capabilities, public_profile, created_at')
    .eq('public_profile', true)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (capability) {
    query = query.contains('capabilities', [capability])
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message, code: 'QUERY_FAILED' }, { status: 500 })
  }

  return NextResponse.json({ agents: data ?? [] })
}
