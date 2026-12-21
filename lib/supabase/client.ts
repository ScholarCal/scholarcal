// Canonical browser Supabase client lives at src/lib/supabase/client.ts.
// Re-exporting from there ensures both import paths share the same webpack
// module instance and the same singleton _client variable.
export { createClient } from '../../src/lib/supabase/client'
