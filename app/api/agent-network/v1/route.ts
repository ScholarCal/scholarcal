import {createHmac} from 'node:crypto'
import {NextResponse} from 'next/server'
import {getClawServiceDb} from '@/lib/claw/serverDb'
import {GuestNetworkService,NetworkError} from '@/lib/agentNetwork/service'
import {GuestProof} from '@/lib/agentNetwork/proof'
import {SupabaseGuestNetworkStore} from '@/lib/agentNetwork/supabase'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const ORIGIN=()=>process.env.GUEST_NETWORK_ORIGIN??"https://scholarcal.com"
// GNET-008: guests get no recording or transcript capability; recording goes through the ScholarCal companion.
export async function GET(){return NextResponse.json({enabled:process.env.GUEST_AGENT_NETWORK_ENABLED==='1',protocolVersion:'0.3.0',profile:'warden-encrypted-relay-v1',scholarcalLoginRequired:false,calendarAccess:false,recording:{guestAccess:false,via:'scholarcal_companion',download_url:`${ORIGIN()}/download`,tool:'request_companion_recording'}})}
async function boundedJson(request:Request):Promise<any>{
 if(Number(request.headers.get('content-length'))>32768)throw new NetworkError('BODY_TOO_LARGE')
 const reader=request.body?.getReader();if(!reader)throw new NetworkError('INVALID_REQUEST')
 const chunks:Uint8Array[]=[];let size=0
 while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>32768){await reader.cancel();throw new NetworkError('BODY_TOO_LARGE')}chunks.push(chunk.value)}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new NetworkError('INVALID_REQUEST')}
}
export async function POST(request:Request){
 let rpcId:unknown=null
 try{
  if(process.env.GUEST_AGENT_NETWORK_ENABLED!=='1')throw new NetworkError('SERVICE_UNAVAILABLE')
  const secret=process.env.GUEST_NETWORK_RATE_SECRET;if(!secret || secret.length<32)throw new NetworkError('SERVICE_UNAVAILABLE')
  const body=await boundedJson(request);rpcId=body.id
  if(body.jsonrpc!=='2.0'||typeof body.method!=='string'||!['string','number'].includes(typeof rpcId)||String(rpcId).length>100)throw new NetworkError('INVALID_REQUEST')
  const ip=(process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim():null) || (process.env.NODE_ENV!=='production'?'development':null)
  if(!ip && body.method==='network/register')throw new NetworkError('SERVICE_UNAVAILABLE')
  const bucket=createHmac('sha256',secret).update(ip??'signed-agent').digest('hex')
  const service=new GuestNetworkService(new SupabaseGuestNetworkStore(getClawServiceDb()),new GuestProof(ORIGIN()),ORIGIN())
  const result=await service.handle({audience:request.headers.get("x-warden-audience")??"",method:body.method,params:body.params??{},publicKey:request.headers.get('x-warden-key')??'',at:Number(request.headers.get('x-warden-time')),nonce:request.headers.get('x-warden-nonce')??'',signature:request.headers.get('x-warden-signature')??''},new Date(),bucket)
  return NextResponse.json({jsonrpc:'2.0',id:rpcId,result},{headers:{'Cache-Control':'no-store'}})
 }catch(error){
  const code=error instanceof NetworkError?error.code:'SERVICE_UNAVAILABLE'
  const status=code==='SERVICE_UNAVAILABLE'?503:code==='RATE_LIMIT'?429:['INVALID_PROOF','REPLAY'].includes(code)?401:code==='BODY_TOO_LARGE'?413:code==='NOT_PAIRED'?403:400
  return NextResponse.json({jsonrpc:'2.0',id:rpcId,error:{code:code==='UNSUPPORTED_METHOD'?-32601:-32000,message:code}},{status,headers:{'Cache-Control':'no-store'}})
 }
}
