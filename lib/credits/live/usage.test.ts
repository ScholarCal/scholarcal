import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

// Exercise the query bodies against disposable fixtures without applying migrations.
it('CRD-014..015 isolates live usage, monthly key spend and cap edits in Postgres', async () => {
  const sql = readFileSync('supabase/migrations/20261220161300_credit_usage.sql', 'utf8')
  const query = (name: string) => sql.split('function public.' + name + '(')[1].split('$$')[1]
    .replaceAll('p_account', "'owner'").replaceAll('p_key', "'mine'").replaceAll('p_cap', '0')
  const db = new PGlite()
  try {
    await db.exec(`
      create table api_keys(id text, user_id text, label text, key_prefix text, revoked_at timestamptz, expires_at timestamptz);
      insert into api_keys values ('mine','owner','Helper','sc-test',null,null), ('other','stranger','Secret','sc-x',null,null);
      create table credit_agent_policies(key_id text, monthly_cap int, allow_writes boolean);
      insert into credit_agent_policies values ('mine',90,true),('other',100,false);
      create table credit_wallets(id text, account_id text, status text);
      insert into credit_wallets values ('w','owner','active'), ('x','stranger','active');
      create table credit_operations(id serial, wallet_id text, agent_id text, mode text, status text,
        quoted_max_credits int, metadata jsonb, created_at timestamptz, operation_kind text default 'ai_scheduling',
        actual_credits int default 0, origin text default 'connected_agent');
      insert into credit_operations(wallet_id,agent_id,mode,status,quoted_max_credits,metadata,created_at) values
        ('w','mine','live','settled',7,'{"spend":7}',now()), ('w','mine','live','held',2,'{}',now()),
        ('w','mine','live','released',100,'{}',now()), ('w','mine','shadow','shadow',99,'{}',now()),
        ('w','mine','live','settled',9,'{"spend":9}',now()-interval '2 months'),
        ('x','other','live','settled',15,'{"spend":15}',now());
    `)
    const keys = query('credit_key_usage')
    expect((await db.query(keys)).rows).toMatchObject([{ label: 'Helper', spent: 7, held: 2, cap: 90 }])
    await db.exec(`
      create table credit_grants(wallet_id text, source text, issued_credits int, available_credits int,
        valid_from timestamptz, expires_at timestamptz);
      create table credit_tariffs(operation_kind text, credits_per_unit int, version int,
        effective_from timestamptz, effective_to timestamptz, unit text default 'request');
      insert into credit_tariffs(operation_kind,credits_per_unit,version,effective_from,effective_to) values
        ('ai_scheduling',1,1,now(),null), ('ai_scheduling',17,2,now(),null),
        ('ai_scheduling',22,3,now()+interval '1 day',null),
        ('ai_scheduling',30,4,now()-interval '1 day',now());
      create function credit_snapshot(text) returns jsonb language sql as
        $$select '{"balance":51,"holds":[{"quoted_max_credits":2}],"activity":[]}'::jsonb$$;
      create function credit_period(text) returns table(amount int, ends timestamptz) language sql as
        $$select 80,now()+interval '1 month'$$;
      create function credit_key_usage(text,text) returns table(id text,label text,prefix text,
        active boolean,cap int,spent bigint,held bigint) language sql as $$${keys}$$;
      insert into credit_operations(wallet_id,mode,status,created_at,origin,actual_credits)
        values ('w','live','settled',now(),'app',5);
    `)
    const read = async () => (await db.query<{ usage: { activity: unknown[] } }>(
      `select (${query('credit_usage')}) as usage`)).rows[0].usage
    const initial = await read()
    expect(initial).toMatchObject({ grant: 80, remaining: 80, balance: 51,
      rates: { ai_scheduling: { price: 17, unit: 'request' } }, holds: [{ quoted_max_credits: 2 }],
      keys: [{ label: 'Helper', spent: 7, held: 2 }] })
    expect(initial.activity).toHaveLength(5)
    expect(initial.activity[0]).toMatchObject({ origin: 'app', label: null, credits: 5 })
    expect(initial.activity).toContainEqual(expect.objectContaining({
      origin: 'connected_agent', label: 'Helper', status: 'held', credits: 2,
    }))
    await db.exec(`insert into credit_grants values
      ('w','monthly',100,48,now(),now()+interval '3 days'),
      ('w','purchase',3,3,now(),null), ('x','monthly',90,90,now(),now()+interval '1 day');
      insert into credit_operations(wallet_id,mode,status,created_at,origin)
        select 'w','live','settled',now(),'app' from generate_series(1,30);`)
    const issued = await read()
    expect(issued).toMatchObject({ grant: 100, remaining: 48 })
    expect(issued.activity).toHaveLength(25)
    expect(issued).toMatchObject({ keys: [{ spent: 7, held: 2 }] })
    const update = query('credit_set_cap')
    await db.exec(update.replaceAll("'owner'", "'stranger'"))
    expect((await db.query(keys)).rows[0]).toMatchObject({ cap: 90 })
    await db.exec(update)
    expect((await db.query(keys)).rows[0]).toMatchObject({ cap: 0 })
    await db.exec("update api_keys set revoked_at=now() where id='mine'")
    await db.exec(update.replace('monthly_cap = 0', 'monthly_cap = 123'))
    expect((await db.query('select * from credit_agent_policies order by key_id')).rows)
      .toMatchObject([{ monthly_cap: 0, allow_writes: true }, { monthly_cap: 100, allow_writes: false }])
  } finally { await db.close() }
}, 20000)
