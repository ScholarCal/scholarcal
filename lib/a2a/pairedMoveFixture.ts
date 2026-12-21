// Test-only PostgreSQL session. Keep the route fake's readable IDs by using
// text for identifiers. The function body runs unchanged, including triggers.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

export async function pairedFixture() {
  const pg = new PGlite()
  await pg.exec(`
    create type booking_state as enum ('agreed','countered');
    create type message_kind as enum ('accept','reject','counter');
    create table agent_booking_negotiations(id text primary key, owner_user_id text, host_agent_id text,
      guest_agent_id text, title text, status booking_state, metadata jsonb, agreed_candidate_id text);
    create table user_events(id text primary key,user_id text,title text,start_time timestamptz,end_time timestamptz,
      status text,source text,last_command_id text,version integer,all_day boolean,updated_at timestamptz);
    create table external_events(id text,user_id text,title text,start_time timestamptz,end_time timestamptz,status text);
    create table claw_agent_pairs(user_id text,local_did text,peer_did text,status text,peer_human_name text);
    create table user_settings(user_id text,schedule_over_clashes boolean);
    create table agent_booking_candidates(id text default gen_random_uuid(), negotiation_id text,proposed_by_agent_id text,
      start_time timestamptz,end_time timestamptz,timezone text,status text,rank int);
    create table agent_booking_messages(negotiation_id text,from_agent_id text,message_type message_kind,payload jsonb);
    create table a2a_inbound_requests(user_id text,local_did text,peer_did text,message_id text,skill text,
      task_state text,context_id text,negotiation_id text,response jsonb,viewed_at timestamptz);
    create table notification_queue(user_id text,entity_type text,entity_id text,channel text,title text,body text,
      payload jsonb,status text,scheduled_for timestamptz,sent_at timestamptz,idempotency_key text unique);
    create function fail_write() returns trigger language plpgsql as $$ begin raise exception 'injected'; end $$;
  `)
  const sql = readFileSync('supabase/migrations/20261220153000_decline_overlap.sql','utf8')
  const functions = sql.split('revoke all')[0].replace('p_sender uuid, p_peer uuid','p_sender text, p_peer text')
  await pg.exec(functions)
  await pg.exec(functions) // Replaying the function definitions must be safe.
  const names = ['agent_booking_negotiations','user_events','agent_booking_candidates','agent_booking_messages',
    'a2a_inbound_requests','notification_queue','external_events','user_settings']
  type Tables = Record<string, Record<string, any>[]>
  async function seed(tables: Tables) {
    await pg.exec('truncate ' + names.join(','))
    for (const name of names) {
      if (tables[name]?.length) await pg.query(`insert into ${name} select * from jsonb_populate_recordset(null::${name}, $1)`,
        [JSON.stringify(tables[name])])
    }
  }
  async function snapshot(): Promise<Tables> {
    const result: Tables = {}
    for (const name of names) result[name] = (await pg.query<Record<string, any>>(`select * from ${name} order by ctid`)).rows
    return JSON.parse(JSON.stringify(result))
  }
  async function apply(sender: string, peer: string, move: unknown, action: string) {
    return (await pg.query<{ moved: any }>('select apply_paired_move($1,$2,$3,$4) moved',
      [sender,peer,JSON.stringify(move),action])).rows[0].moved
  }
  function rpc(tables: Tables) {
    return async (name: string, args: any) => {
      if (name !== 'apply_paired_move') throw new Error(name)
      await seed(tables)
      const data = await apply(args.p_sender,args.p_peer,args.p_move,args.p_action)
      const rows = await snapshot()
      for (const name of names) {
        tables[name] = rows[name].map(row => {
          const existing = row.id && tables[name]?.find(item => item.id === row.id)
          return existing ? Object.assign(existing,row) : row
        })
      }
      return { data, error: null }
    }
  }
  return { pg, seed, snapshot, apply, rpc }
}
