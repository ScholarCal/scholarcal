/**
 * Agent identity — resolve and manage agent profiles.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export type AgentProfile = {
  id: string
  userId: string
  displayName: string
  preferences: Record<string, unknown>
  autoAcceptThreshold: number
}

/** Placeholder used before a user's real name/email could be resolved. */
const GENERIC_AGENT_DISPLAY_NAME = 'ScholarCal Agent'

/**
 * Resolves a sensible default agent display name from the user's own auth
 * profile — their full name if set, else the local part of their email —
 * so outbound negotiation emails read as "sent by <the actual user>'s
 * ScholarCal agent" rather than a generic persona name.
 */
async function resolveDefaultDisplayName(userId: string): Promise<string> {
  try {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const admin = createAdminClient()
    const { data } = await admin.auth.admin.getUserById(userId)
    const metadataName = data.user?.user_metadata?.full_name
    if (typeof metadataName === 'string' && metadataName.trim()) return metadataName.trim()
    const email = data.user?.email
    if (email) return email.split('@')[0]
  } catch {
    // fall through to generic default
  }
  return GENERIC_AGENT_DISPLAY_NAME
}

/**
 * Get or create an agent profile for a user.
 * Auto-creates on first use.
 */
export async function getOrCreateAgentProfile(
  supabase: SupabaseClient,
  userId: string
): Promise<AgentProfile> {
  // Try to find existing
  const { data: existing } = await supabase
    .from('agent_profiles')
    .select('*')
    .eq('user_id', userId)
    .single()

  if (existing) {
    // Self-heal profiles created before the display name defaulted to the
    // user's own name — a stale placeholder is corrected once, in place.
    let displayName = existing.display_name
    if (displayName === GENERIC_AGENT_DISPLAY_NAME || displayName === 'AI Secretary') {
      const resolved = await resolveDefaultDisplayName(userId)
      if (resolved !== GENERIC_AGENT_DISPLAY_NAME && resolved !== displayName) {
        await supabase.from('agent_profiles').update({ display_name: resolved }).eq('id', existing.id)
        displayName = resolved
      }
    }
    return {
      id: existing.id,
      userId: existing.user_id,
      displayName,
      preferences: existing.preferences ?? {},
      autoAcceptThreshold: existing.auto_accept_threshold ?? 0.8,
    }
  }

  // Create new profile
  const { data: created, error } = await supabase
    .from('agent_profiles')
    .insert({
      user_id: userId,
      display_name: await resolveDefaultDisplayName(userId),
      preferences: {},
      auto_accept_threshold: 0.8,
    })
    .select()
    .single()

  if (error) throw new Error(`Failed to create agent profile: ${error.message}`)

  return {
    id: created.id,
    userId: created.user_id,
    displayName: created.display_name,
    preferences: created.preferences ?? {},
    autoAcceptThreshold: created.auto_accept_threshold ?? 0.8,
  }
}

/**
 * Resolve an agent by email — looks up auth.users → agent_profiles.
 * Returns null if user not on platform or no agent profile.
 */
export async function resolveAgentByEmail(
  supabase: SupabaseClient,
  email: string
): Promise<AgentProfile | null> {
  // Registration lookup is service-role-only by design. Keep that privileged
  // lookup inside the identity boundary, then use the caller's scoped client
  // for the actual agent-profile read.
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const admin = createAdminClient()
  const { data: userId, error: lookupError } = await (admin as any)
    .rpc('get_supabase_user_id_by_email', { p_email: email.trim().toLowerCase() })

  if (lookupError || !userId) return null

  const { data: profile } = await supabase
    .from('agent_profiles')
    .select('*')
    .eq('user_id', userId)
    .single()

  if (!profile) return null

  return {
    id: profile.id,
    userId: profile.user_id,
    displayName: profile.display_name,
    preferences: profile.preferences ?? {},
    autoAcceptThreshold: profile.auto_accept_threshold ?? 0.8,
  }
}

/**
 * Resolve agent by contact name — contacts → email → agent.
 */
export async function resolveAgentByContact(
  supabase: SupabaseClient,
  userId: string,
  contactName: string
): Promise<{ agent: AgentProfile | null; email: string | null; onPlatform: boolean }> {
  // Find contact by name (case-insensitive)
  const { data: contacts } = await supabase
    .from('contacts')
    .select('email, name')
    .eq('user_id', userId)
    .ilike('name', `%${contactName}%`)
    .limit(5)

  if (!contacts || contacts.length === 0) {
    return { agent: null, email: null, onPlatform: false }
  }

  // Use the first match (closest name match)
  const contact = contacts[0]

  // Try to resolve as on-platform agent
  const agent = await resolveAgentByEmail(supabase, contact.email)

  return {
    agent,
    email: contact.email,
    onPlatform: agent !== null,
  }
}

/**
 * Instance wrapper over the functions above, holding one supabase client
 * across calls — lets NegotiationEngine hold `this.identity` as a uniform
 * collaborator instead of threading `supabase` through every call site.
 */
export class AgentIdentityService {
  constructor(private readonly supabase: SupabaseClient) {}

  getOrCreateProfile(userId: string): Promise<AgentProfile> {
    return getOrCreateAgentProfile(this.supabase, userId)
  }

  resolveByEmail(email: string): Promise<AgentProfile | null> {
    return resolveAgentByEmail(this.supabase, email)
  }

  resolveByContact(userId: string, contactName: string) {
    return resolveAgentByContact(this.supabase, userId, contactName)
  }
}
