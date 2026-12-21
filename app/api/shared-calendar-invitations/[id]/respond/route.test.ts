import { beforeEach, describe, expect, it, vi } from 'vitest'
const { auth, rpc } = vi.hoisted(() => ({auth:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/auth/requestAuth',()=>({authenticateRequest:auth}))
import { POST } from './route'
const id='11111111-1111-4111-8111-111111111111'
beforeEach(()=>{auth.mockResolvedValue({user:{id:'me'},supabase:{rpc}});rpc.mockResolvedValue({data:{success:true},error:null})})
describe('email-bound calendar inbox response',()=>{
 it('authenticates bearer/cookie input before resolving an invitation',async()=>{auth.mockResolvedValueOnce(null);const r=await POST(new Request('http://localhost',{method:'POST'}),{params:Promise.resolve({id})});expect(r.status).toBe(401)})
 it('passes only stored invitation identity and decision; client cannot choose role',async()=>{const request=new Request('http://localhost',{method:'POST',body:JSON.stringify({decision:'accept',role:'owner',user_id:'other'})});const r=await POST(request,{params:Promise.resolve({id})});expect(r.status).toBe(200);expect(rpc).toHaveBeenCalledWith('respond_shared_calendar_inbox',{p_invitation_id:id,p_decision:'accept'})})
 it('preserves a race/conflict instead of reporting success',async()=>{rpc.mockResolvedValueOnce({error:{code:'23505',message:'Invitation already resolved'}});const r=await POST(new Request('http://localhost',{method:'POST',body:JSON.stringify({decision:'decline'})}),{params:Promise.resolve({id})});expect(r.status).toBe(409)})
})
