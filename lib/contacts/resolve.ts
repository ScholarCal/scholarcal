import type { SupabaseClient } from '@supabase/supabase-js'

export type ResolvedContact = {
  resolved: true
  contact: { id: string; name: string; email: string | null; role: string | null; organization: string | null }
}

export type UnresolvedContact = {
  resolved: false
  reason: string
  candidates?: { id: string; name: string; email: string | null }[]
}

export type ContactResolution = ResolvedContact | UnresolvedContact

/**
 * Resolve a contact by name (case-insensitive LIKE search).
 * - Single match → returns contact with email
 * - Zero matches → unresolved
 * - Multiple matches → unresolved with candidate list for disambiguation
 */
export async function resolveContact(
  supabase: SupabaseClient,
  userId: string,
  name: string,
): Promise<ContactResolution> {
  const { data: matches, error } = await supabase
    .from('contacts')
    .select('id, name, email, role, organization')
    .eq('user_id', userId)
    .ilike('name', `%${name}%`)
    .limit(5)

  if (error) {
    return { resolved: false, reason: error.message }
  }

  if (!matches || matches.length === 0) {
    return { resolved: false, reason: `No contact found matching "${name}"` }
  }

  if (matches.length === 1) {
    return { resolved: true, contact: matches[0] }
  }

  return {
    resolved: false,
    reason: `Multiple contacts match "${name}". Please be more specific.`,
    candidates: matches.map(m => ({ id: m.id, name: m.name, email: m.email })),
  }
}
