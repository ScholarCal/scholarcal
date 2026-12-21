import {PGlite} from '@electric-sql/pglite';
import {it} from 'vitest';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
it('enforces the guest relay SQL contract and denies browser roles',async()=>{
const db=new PGlite();try{
await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;');
await db.exec(await readFile(new URL('../../supabase/migrations/20261119210000_guest_agent_network.sql',import.meta.url),'utf8'));
const now='2026-11-05T10:00:00Z';
async function call(actor:string,method:string,params:Record<string,unknown>={}):Promise<any>{return (await db.query<{result:any}>('SELECT public.agn_dispatch($1,$2,$3::jsonb,$4::timestamptz) AS result',[actor,method,JSON.stringify(params),now])).rows[0].result;}
for(const who of ['a','b','c'])await call(who,'network/register',{publicKey:who,boxKey:'box-'+who,displayName:who,registration:{signature:'test'}});
await assert.rejects(()=>db.query('SELECT public.agn_claim_nonce($1,$2,$3::timestamptz,$4) AS result',['unregistered','nonce',now,null]),/NOT_REGISTERED/);
assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM public.agn_nonces WHERE did=$1',['unregistered'])).rows[0].n,0);
assert.equal(await (await db.query<{result:boolean}>('SELECT public.agn_claim_nonce($1,$2,$3::timestamptz,$4) AS result',['a','nonce',now,'ip'])).rows[0].result,true);
assert.equal(await (await db.query<{result:boolean}>('SELECT public.agn_claim_nonce($1,$2,$3::timestamptz,$4) AS result',['a','nonce',now,'ip'])).rows[0].result,false);
const invite=await call('a','pair/invite',{secretHash:'invite-one'});
const pending=await call('b','pair/accept',{secretHash:'invite-one'});
await assert.rejects(()=>call('c','pair/accept',{secretHash:'invite-one'}),/INVITE_UNAVAILABLE/);
const envelope={v:1,ephemeralKey:'opaque',nonce:'nonce',ciphertext:'encrypted'};
const msg={message:{messageId:'one',metadata:{recipient:'b'},parts:[{kind:'data',data:envelope}]}};
await assert.rejects(()=>call('a','message/send',msg),/NOT_PAIRED/);
await assert.rejects(()=>call('b','pair/confirm',{id:pending.id}),/PAIR_NOT_APPROVABLE/);
await call('a','pair/confirm',{id:pending.id});
const sent=await call('a','message/send',msg);assert.equal(sent.kind,'task');
assert.equal((await call('a','message/send',msg)).id,sent.id);
await assert.rejects(()=>call('a','message/send',{message:{...msg.message,parts:[{kind:'data',data:{...envelope,ciphertext:'different'}}]}}),/IDEMPOTENCY_CONFLICT/);
assert.equal((await call('b','messages/list')).tasks.length,1);
await assert.rejects(()=>call('c','tasks/get',{id:sent.id}),/MESSAGE_UNAVAILABLE/);
await assert.rejects(()=>call('a','message/ack',{id:sent.id}),/MESSAGE_UNAVAILABLE/);
await call('b','message/ack',{id:sent.id});assert.equal((await call('a','tasks/get',{id:sent.id})).status.state,'completed');
await call('a','pair/revoke',{id:pending.id});
await assert.rejects(()=>call('a','message/send',{message:{...msg.message,messageId:'two'}}),/NOT_PAIRED/);
await call('a','pair/invite',{secretHash:'invite-two'});await call('b','pair/accept',{secretHash:'invite-two'});await call('a','pair/confirm',{id:pending.id});
assert.equal((await call('b','messages/list')).tasks.length,0);
await assert.rejects(()=>call('a','tasks/get',{id:sent.id}),/MESSAGE_UNAVAILABLE/);
for(let i=0;i<20;i++)await call('c','pair/invite',{secretHash:'bulk-'+i});
await assert.rejects(()=>call('c','pair/invite',{secretHash:'bulk-over'}),/PAIR_LIMIT/);
await db.exec('SET ROLE anon');await assert.rejects(()=>db.query('SELECT * FROM public.agn_nodes'),/permission denied/);await assert.rejects(()=>call('a','pairs/list'),/permission denied/);await db.exec('RESET ROLE');
}finally{await db.close();}
},10000);
