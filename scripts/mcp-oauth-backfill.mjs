// Operator-only launch step. Use injected configuration. Never print owner IDs.
import { createClient } from '@supabase/supabase-js'

if (process.env.MCP_OAUTH_ENABLED !== 'true' || process.env.CREDITS_LIVE !== 'true') {
  throw new Error('Both MCP OAuth and live credits must be enabled for this maintenance process')
}
const owners = new Set((process.env.CREDITS_LIVE_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean))
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
for (const owner_id of owners) {
  const { error } = await db.rpc('mcp_backfill', { owner_id })
  if (error) throw new Error('Backfill failed. Check the live owner list and migration, then retry.')
}
console.log('Processed %d live credit owners', owners.size)
