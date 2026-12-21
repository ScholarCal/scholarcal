import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Upsert contacts from event participants.
 * Called after commitEvent() succeeds. Best-effort — never throws.
 */
export async function upsertContactFromEvent(
  supabase: SupabaseClient,
  userId: string,
  participants: { name?: string; email: string }[],
  _eventTitle?: string,
): Promise<void> {
  for (const p of participants) {
    if (!p.email) continue
    try {
      // Try insert first — if conflict on (user_id, email), update meeting_count
      const { data: existing } = await supabase
        .from('contacts')
        .select('id, meeting_count')
        .eq('user_id', userId)
        .eq('email', p.email)
        .maybeSingle()

      if (existing) {
        await supabase
          .from('contacts')
          .update({
            meeting_count: (existing.meeting_count ?? 0) + 1,
            last_contacted_at: new Date().toISOString(),
            ...(p.name ? { name: p.name } : {}),
          })
          .eq('id', existing.id)
      } else {
        await supabase
          .from('contacts')
          .insert({
            user_id: userId,
            name: p.name ?? p.email.split('@')[0],
            email: p.email,
            meeting_count: 1,
            last_contacted_at: new Date().toISOString(),
          })
      }
    } catch {
      // Best-effort — don't break the caller
    }
  }
}

/**
 * Upsert contacts from email recipients.
 * Called after email send succeeds. Best-effort — never throws.
 */
export async function upsertContactFromEmail(
  supabase: SupabaseClient,
  userId: string,
  recipients: string[],
): Promise<void> {
  for (const email of recipients) {
    if (!email) continue
    try {
      const { data: existing } = await supabase
        .from('contacts')
        .select('id, email_count')
        .eq('user_id', userId)
        .eq('email', email)
        .maybeSingle()

      if (existing) {
        await supabase
          .from('contacts')
          .update({
            email_count: (existing.email_count ?? 0) + 1,
            last_contacted_at: new Date().toISOString(),
          })
          .eq('id', existing.id)
      } else {
        await supabase
          .from('contacts')
          .insert({
            user_id: userId,
            name: email.split('@')[0],
            email,
            email_count: 1,
            last_contacted_at: new Date().toISOString(),
          })
      }
    } catch {
      // Best-effort
    }
  }
}
