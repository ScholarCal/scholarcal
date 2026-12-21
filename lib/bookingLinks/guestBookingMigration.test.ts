import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261119090000_guest_booking_links_and_branding.sql'), 'utf8')
const fn = (name: string) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`)
  return sql.slice(start, sql.indexOf('$function$;', start))
}

describe('guest booking migration contract', () => {
  it('TC-BKL-MIG-01: is additive and idempotent', () => {
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION)\b/i)
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS visitor_note/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_link_rate_limit_events/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_page_branding/)
    for (const policy of sql.matchAll(/CREATE POLICY "([^"]+)"/g)) expect(sql).toContain(`DROP POLICY IF EXISTS "${policy[1]}"`)
  })

  it('TC-BKL-MIG-02: reservation serialises per owner and refuses overlaps across all of the owner\'s links', () => {
    const body = fn('reserve_booking_link_slot')
    expect(body).toMatch(/auth\.role\(\) IS DISTINCT FROM 'service_role'/)
    expect(body).toMatch(/pg_advisory_xact_lock\(hashtextextended\('booking-link-owner:' \|\| v_owner::text/)
    expect(body).toMatch(/l\.owner_user_id = v_owner/)
    expect(body).toMatch(/r\.slot_start < p_slot_end\s+AND r\.slot_end > p_slot_start/)
    expect(body).toMatch(/WHEN unique_violation THEN\s+RETURN NULL/)
  })

  it('TC-BKL-MIG-05: reservations whose event was deleted stop holding time on every link', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS event_linked_at timestamptz/)
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS booking_link_reservations_mark_event_linked ON public\.booking_link_reservations;\s+CREATE TRIGGER booking_link_reservations_mark_event_linked\s+BEFORE INSERT OR UPDATE OF event_id/)
    expect(fn('booking_link_reservations_mark_event_linked')).toMatch(/IF NEW\.event_id IS NOT NULL AND NEW\.event_linked_at IS NULL THEN\s+NEW\.event_linked_at := now\(\)/)
    // Backfill is re-runnable: it only touches rows that are still unmarked.
    expect(sql).toMatch(/SET event_linked_at = created_at\s+WHERE event_linked_at IS NULL/)
    const body = fn('reserve_booking_link_slot')
    const overlap = body.slice(body.indexOf('IF EXISTS'), body.indexOf('RETURN NULL'))
    expect(overlap).toMatch(/r\.status = 'confirmed'\s+AND NOT \(r\.event_id IS NULL AND r\.event_linked_at IS NOT NULL\)/)
    // A stale row at the same start on this link is cleared so the unique key cannot refuse a freed slot.
    expect(body).toMatch(/DELETE FROM public\.booking_link_reservations\s+WHERE booking_link_id = p_booking_link_id\s+AND slot_start = p_slot_start\s+AND \(status <> 'confirmed' OR \(event_id IS NULL AND event_linked_at IS NOT NULL\)\)/)
    expect(body.indexOf('DELETE FROM')).toBeGreaterThan(body.indexOf('IF EXISTS'))
    expect(body.indexOf('DELETE FROM')).toBeLessThan(body.indexOf('INSERT INTO'))
  })

  it('TC-BKL-MIG-03: guest-facing RPCs and tables are closed to anon/authenticated', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.reserve_booking_link_slot\([^)]*\) FROM PUBLIC, anon, authenticated;/)
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.consume_booking_link_budget\([^)]*\) FROM PUBLIC, anon, authenticated;/)
    expect(sql).toMatch(/ALTER TABLE public\.booking_link_rate_limit_events ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/ALTER TABLE public\.booking_page_branding ENABLE ROW LEVEL SECURITY/)
    expect(sql).not.toMatch(/GRANT [^;]* TO anon/)
    expect(sql).toMatch(/USING \(user_id = auth\.uid\(\)\) WITH CHECK \(user_id = auth\.uid\(\)\)/)
  })

  it('TC-BKL-MIG-04: the budget stores only digests and bounds both IP and link', () => {
    const body = fn('consume_booking_link_budget')
    expect(body).toMatch(/\^\[0-9a-f\]\{64\}\$/)
    expect(body).toMatch(/v_link_count >= v_link_limit OR v_ip_count >= v_ip_limit/)
    expect(body).toMatch(/p_action = 'book'/)
  })
})
