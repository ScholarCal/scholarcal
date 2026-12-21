import {afterEach,describe,expect,it,vi} from 'vitest'
vi.mock('@/lib/claw/serverDb',()=>({getClawServiceDb:vi.fn(()=>{throw new Error('database must not be reached')})}))
import {GET,POST} from '@/app/api/agent-network/v1/route'
afterEach(()=>vi.unstubAllEnvs())
describe('guest network HTTP boundary',()=>{
 it('reports guest access without implying calendar authority',async()=>{
  vi.stubEnv('GUEST_AGENT_NETWORK_ENABLED','0')
  const response=await GET();const body=await response.json()
  expect(body).toMatchObject({enabled:false,scholarcalLoginRequired:false,calendarAccess:false})
  // GNET-008: guests never get recording; the capability points to the companion.
  expect(body.recording).toEqual({guestAccess:false,via:'scholarcal_companion',download_url:'https://scholarcal.com/download',tool:'request_companion_recording'})
 })
 it('fails closed before parsing when disabled',async()=>{
  vi.stubEnv('GUEST_AGENT_NETWORK_ENABLED','0')
  const response=await POST(new Request('https://scholarcal.com/api/agent-network/v1',{method:'POST',body:'not json'}))
  expect(response.status).toBe(503)
  expect((await response.json()).error.message).toBe('SERVICE_UNAVAILABLE')
 })
 it('requires shared abuse control configuration',async()=>{
  vi.stubEnv('GUEST_AGENT_NETWORK_ENABLED','1');vi.stubEnv('GUEST_NETWORK_RATE_SECRET','')
  expect((await POST(new Request('https://scholarcal.com/api/agent-network/v1',{method:'POST',body:'{}'}))).status).toBe(503)
 })
 it('rejects oversized requests before accessing storage',async()=>{
  vi.stubEnv('GUEST_AGENT_NETWORK_ENABLED','1');vi.stubEnv('GUEST_NETWORK_RATE_SECRET','test-secret-with-at-least-thirty-two-characters')
  expect((await POST(new Request('https://scholarcal.com/api/agent-network/v1',{method:'POST',headers:{'content-length':'40000'},body:'{}'}))).status).toBe(413)
 })
 it('rejects missing identity proof before accessing storage',async()=>{
  vi.stubEnv('GUEST_AGENT_NETWORK_ENABLED','1');vi.stubEnv('GUEST_NETWORK_RATE_SECRET','test-secret-with-at-least-thirty-two-characters')
  // Initialization requires storage: mock it without credentials; proof must fail first.
  const {getClawServiceDb}=await import('@/lib/claw/serverDb');vi.mocked(getClawServiceDb).mockReturnValue({rpc:vi.fn()} as never)
  const response=await POST(new Request('https://scholarcal.com/api/agent-network/v1',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:'test',method:'pairs/list',params:{}})}))
  expect(response.status).toBe(401)
 })
})
