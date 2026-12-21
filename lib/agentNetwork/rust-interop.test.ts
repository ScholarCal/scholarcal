import {it,expect} from 'vitest'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {GuestNetworkService,type GuestNetworkStore} from './service'
import {GuestProof} from './proof'

const probe=process.env.WARDEN_RUST_PROBE
it.skipIf(!probe)('accepts the real Rust signed client through encrypted delivery and revocation',async()=>{
 const db=new PGlite();let origin=''
 const store:GuestNetworkStore={
  async claim(did,nonce,now,bucket){return (await db.query<{result:boolean}>('SELECT public.agn_claim_nonce($1,$2,$3::timestamptz,$4) AS result',[did,nonce,now.toISOString(),bucket])).rows[0].result},
  async dispatch(did,method,params,now){return (await db.query<{result:unknown}>('SELECT public.agn_dispatch($1,$2,$3::jsonb,$4::timestamptz) AS result',[did,method,JSON.stringify(params),now.toISOString()])).rows[0].result},
 }
 const server=createServer(async(request,response)=>{
  try{
   let bytes=Buffer.alloc(0);for await(const part of request){bytes=Buffer.concat([bytes,part]);if(bytes.length>32768)throw Error('BODY_TOO_LARGE')}
   const body=JSON.parse(bytes.toString('utf8'));const h=request.headers
   const result=await new GuestNetworkService(store,new GuestProof(origin)).handle({audience:String(h['x-warden-audience']),method:body.method,params:body.params,publicKey:String(h['x-warden-key']),at:Number(h['x-warden-time']),nonce:String(h['x-warden-nonce']),signature:String(h['x-warden-signature'])},new Date(),'test-only-ip')
   response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result}))
  }catch{response.writeHead(400,{'content-type':'application/json'});response.end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32000,message:'OPERATION_REJECTED'}}))}
 })
 try {
  await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;')
  await db.exec(await readFile(new URL('../../supabase/migrations/20261119210000_guest_agent_network.sql',import.meta.url),'utf8'))
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const address=server.address();if(!address || typeof address==='string')throw Error('No test address')
  origin=`http://127.0.0.1:${address.port}`
  const {stdout}=await promisify(execFile)(probe!,[origin+'/api/agent-network/v1'],{timeout:30000})
  expect(stdout).toContain('idempotent retry and revocation passed')
 } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));await db.close()}
},45000)
