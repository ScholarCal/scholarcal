import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/supabase'

// Module-level singleton — prevents multiple GoTrueClient instances
// (React Strict Mode double-mounts components; this guards against that too)
let _client: ReturnType<typeof createBrowserClient<Database>> | undefined

function getSupabasePublicKey() {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
}

export function createClient() {
  if (_client) return _client
  _client = createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    getSupabasePublicKey()!
  )
  return _client
}
