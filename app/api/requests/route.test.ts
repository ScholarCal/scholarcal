import { beforeEach, describe, expect, it, vi } from 'vitest'
const { auth, db, writes, rows }=vi.hoisted(()=>{
 const writes=vi.fn();const rows:Record<string,unknown>={agent_profiles:{id:'agent-1'},agent_messages:[],a2a_inbound_requests:[],calendar_event_invitations:[{id:'invite-1',event_title:'Study',sender_name:'Alex',proposed_start_time:'2026-09-23T20:00:00Z',proposed_end_time:'2026-09-23T21:00:00Z'}]}
 const from=vi.fn((table:string)=>{const q:any={};for(const method of ['select','eq','neq','or','order','limit','in'])q[method]=vi.fn(()=>q);q.maybeSingle=vi.fn(async()=>({data:rows[table],error:null}));q.then=(resolve:any)=>Promise.resolve({data:rows[`${table}:list`]??rows[table]??[],error:null}).then(resolve);q.insert=writes;q.update=writes;return q})
 return {auth:vi.fn(),writes,rows,db:{from,rpc:vi.fn().mockResolvedValue({data:[],error:null})}}
})
vi.mock('@/lib/auth/requestAuth',()=>({authenticateRequest:auth}))
import { GET } from './route'
beforeEach(()=>{vi.clearAllMocks();auth.mockResolvedValue({user:{id:'user-1'},supabase:db})})
describe('shared request inbox',()=>{
 it('forwards native bearer authentication and returns event time facts without accepting anything',async()=>{const request=new Request('http://localhost',{headers:{Authorization:'Bearer native-token'}});const response=await GET(request);expect(response.status).toBe(200);expect(auth).toHaveBeenCalledWith(request);const body=await response.json();expect(body.requests[0]).toMatchObject({from:'Alex',title:'Study',proposedTimes:[{start:'2026-09-23T20:00:00Z'}]});expect(writes).not.toHaveBeenCalled()})
 it('requires authentication',async()=>{auth.mockResolvedValueOnce(null);expect((await GET(new Request('http://localhost'))).status).toBe(401);expect(db.from).not.toHaveBeenCalled()})
 it('loads proposal senders in one batched query',async()=>{
  rows.agent_messages=[1,2,3].map(i=>({id:`msg-${i}`,conversation_id:`conv-${i}`,from_agent_id:i===3?'sender-2':'sender-1',payload:{title:`Sync ${i}`}}))
  rows['agent_profiles:list']=[{id:'sender-1',display_name:'Sam'},{id:'sender-2',display_name:'Riley'}]
  try{
   const body=await (await GET(new Request('http://localhost'))).json()
   expect(body.requests.filter((r:any)=>r.kind==='meeting').map((r:any)=>r.from)).toEqual(['Sam','Sam','Riley'])
   expect(db.from.mock.calls.filter(([t])=>t==='agent_profiles')).toHaveLength(2)
  }finally{rows.agent_messages=[];delete rows['agent_profiles:list']}
 })
})
