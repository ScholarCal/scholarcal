import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';

// Lazy singleton — only created on first call, not at import time.
// This prevents "supabaseUrl is required" errors during Next.js build.
let _supabase: SupabaseClient<Database> | null = null;

function getSupabase(): SupabaseClient<Database> {
  if (!_supabase) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseKey) {
      throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    }
    _supabase = createClient<Database>(supabaseUrl, supabaseKey);
  }
  return _supabase;
}

/** @deprecated Use createClient from @/lib/supabase/server instead */
export const supabase = new Proxy({} as SupabaseClient<Database>, {
  get(_target, prop) {
    return (getSupabase() as any)[prop];
  },
});

/**
 * Event helpers for /api/events/[id].
 *
 * Two things were wrong here and they compounded.
 *
 * These queried an `events` table that no migration creates — it was the
 * pre-`user_events` legacy table, and migration 20250717000134 moved the data
 * out of it and left a note to drop it by hand. Every request through
 * /api/events/[id] therefore returned a 500, including the delete button in the
 * events panel.
 *
 * That masked the worse problem. These run on a *service-role* client, which
 * bypasses RLS, and every function was keyed on the event id alone. The route
 * authenticated the caller and then discarded the user. Had the table existed,
 * any signed-in user could have read, edited, or deleted anyone else's event by
 * guessing an id. So each helper now takes the owner's id and scopes on it — the
 * service-role client cannot be trusted to do that for us.
 */

/** Columns the API returns. Explicit so a new column is a deliberate exposure. */
const EVENT_FIELDS =
  'id, user_id, title, description, start_time, end_time, all_day, status, ' +
  'location, color, kind, task_id, shared_calendar_id, conference_link, ' +
  'conference_type, conference_id, source, tags, created_at, updated_at'

/** Fields a caller may change. Anything else is ignored rather than trusted. */
const MUTABLE_FIELDS = new Set([
  'title', 'description', 'start_time', 'end_time', 'all_day',
  'status', 'location', 'color', 'tags',
])

export type EventRow = Record<string, unknown> & { id: string; user_id: string }

export async function getEvents(userId: string) {
  const { data, error } = await (getSupabase() as any)
    .from('user_events')
    .select(EVENT_FIELDS)
    .eq('user_id', userId)
    .neq('status', 'canceled')
    .order('start_time', { ascending: true });

  if (error) throw error;
  return data;
}

/**
 * Returns null when the event does not exist *or* belongs to someone else.
 *
 * Deliberately the same answer for both: telling a caller "this exists but is
 * not yours" confirms the id, which is the thing they should not learn.
 */
export async function getEventById(id: string, userId: string): Promise<EventRow | null> {
  const { data, error } = await (getSupabase() as any)
    .from('user_events')
    .select(EVENT_FIELDS)
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;
  return (data as EventRow | null) ?? null;
}

export async function createEvent(event: Record<string, unknown>, userId: string) {
  const { data, error } = await (getSupabase() as any)
    .from('user_events')
    .insert([{ ...event, user_id: userId }])
    .select(EVENT_FIELDS)
    .single();

  if (error) throw error;
  return data;
}

/** Returns null when the event is not the caller's, so the route can 404. */
export async function updateEvent(
  id: string,
  updates: Record<string, unknown>,
  userId: string,
): Promise<EventRow | null> {
  // Filter rather than spread: an unfiltered update could carry user_id and
  // hand the row to somebody else.
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(updates)) {
    if (MUTABLE_FIELDS.has(key)) patch[key] = value
  }
  if (Object.keys(patch).length === 0) return getEventById(id, userId)
  patch.updated_at = new Date().toISOString()

  const { data, error } = await (getSupabase() as any)
    .from('user_events')
    .update(patch)
    .eq('id', id)
    .eq('user_id', userId)
    .select(EVENT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return (data as EventRow | null) ?? null;
}

/** False when there was nothing of the caller's to delete. */
export async function deleteEvent(id: string, userId: string): Promise<boolean> {
  const { data, error } = await (getSupabase() as any)
    .from('user_events')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id');

  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}
