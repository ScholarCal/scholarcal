import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

const OWNER = '11111111-1111-4111-8111-111111111111'

it('TC-CMP-REC-SQL-01: one pending request per user, throttled presence, no browser-role access', async () => {
  const db = new PGlite()
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY);
      INSERT INTO auth.users VALUES ('${OWNER}');`)
    const sql = await readFile(new URL('../../supabase/migrations/20261119210100_companion_recording_requests.sql', import.meta.url), 'utf8')
    await db.exec(sql)
    await db.exec(sql) // idempotent

    const insert = (status: string) => db.query(
      `INSERT INTO public.companion_recording_requests (user_id, requester_label, title, status, created_at, expires_at)
       VALUES ($1, 'Warden', 'Sync', $2, now(), now() + interval '2 minutes')`, [OWNER, status])
    await insert('pending')
    await expect(insert('pending')).rejects.toThrow(/duplicate key|unique/)
    await insert('declined')
    await expect(db.query(
      `INSERT INTO public.companion_recording_requests (user_id, requester_label, title, created_at, expires_at)
       VALUES ($1, 'Warden', 'Sync', now(), now() + interval '1 hour')`, [OWNER])).rejects.toThrow(/check/i)

    await db.query(`SELECT public.touch_companion_presence($1, '2026-11-19T15:00:00Z')`, [OWNER])
    await db.query(`SELECT public.touch_companion_presence($1, '2026-11-19T15:00:30Z')`, [OWNER])
    expect((await db.query<{ t: string }>(`SELECT last_seen_at::text AS t FROM public.companion_presence`)).rows[0].t).toContain('15:00:00')
    await db.query(`SELECT public.touch_companion_presence($1, '2026-11-19T15:01:30Z')`, [OWNER])
    expect((await db.query<{ t: string }>(`SELECT last_seen_at::text AS t FROM public.companion_presence`)).rows[0].t).toContain('15:01:30')

    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      await expect(db.query('SELECT * FROM public.companion_recording_requests')).rejects.toThrow(/permission denied/)
      await expect(db.query('SELECT * FROM public.companion_presence')).rejects.toThrow(/permission denied/)
      await expect(db.query(`SELECT public.touch_companion_presence('${OWNER}')`)).rejects.toThrow(/permission denied/)
      await db.exec('RESET ROLE')
    }
  } finally {
    await db.close()
  }
}, 20000)
