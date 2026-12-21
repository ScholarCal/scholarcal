import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

// The hand-written schema lacks the Relationships metadata required by PostgREST.
// Supply it only for this table. All column and mutation types stay schema-derived.
type CalendarSchema = {
  public: {
    Tables: {
      calendar_integrations: Database['public']['Tables']['calendar_integrations'] & { Relationships: [] }
    }
    Views: Record<never, never>
    Functions: Record<never, never>
  }
}

export function calendarIntegrations(client: SupabaseClient<Database>) {
  return (client as unknown as SupabaseClient<CalendarSchema>).from('calendar_integrations')
}
