import { createClient } from '@supabase/supabase-js'

/**
 * Connectivity check used by scripts/test-connections.ts.
 *
 * Two fixes: it probed an `events` table that no migration creates (the
 * pre-`user_events` legacy table), so this reported a broken connection on a
 * perfectly healthy database — and it called itself at module scope, meaning a
 * service-role query fired on import for anyone who so much as referenced the
 * module. The caller decides when to run it now.
 */
export async function testSupabaseConnection() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    return false
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey)
    const { error } = await supabase
      .from('user_events')
      .select('id')
      .limit(1)

    if (error) throw error

    console.log('Successfully connected to Supabase!')
    return true
  } catch (error) {
    console.error('Error connecting to Supabase:', error)
    return false
  }
}
