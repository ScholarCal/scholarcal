import {createHash,randomBytes} from 'node:crypto'
import {z} from 'zod'
import {GuestProof,type ProofRequest} from './proof'

const key=z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const did=z.string().regex(/^did:agn:[A-Za-z0-9_-]{43}$/)
const id=z.string().uuid()
const box=z.object({v:z.literal(1),ephemeralKey:key,nonce:z.string().regex(/^[A-Za-z0-9_-]{16}$/),ciphertext:z.string().min(22).max(22000).regex(/^[A-Za-z0-9_-]+$/)}).strict()
const empty=z.object({}).strict()
const methods:Record<string,z.ZodTypeAny>={
 'network/register':z.object({displayName:z.string().min(1).max(64).regex(/^[^\x00-\x1f]+$/),boxKey:key}).strict(),
 'pair/invite':empty,
 'pair/accept':z.object({invitation:z.string().regex(/^agn1\.did:agn:[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)}).strict(),
 'pair/confirm':z.object({id}).strict(),'pair/revoke':z.object({id}).strict(),'pairs/list':empty,
 'message/send':z.object({message:z.object({messageId:z.string().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),role:z.literal('user'),parts:z.tuple([z.object({kind:z.literal('data'),data:box}).strict()]),metadata:z.object({recipient:did}).strict()}).strict()}).strict(),
 'tasks/get':z.object({id}).strict(),'message/ack':z.object({id}).strict(),'messages/list':empty,
}
export interface GuestNetworkStore {
 claim(did:string,nonce:string,now:Date,registrationBucket:string|null):Promise<boolean>
 dispatch(did:string,method:string,params:unknown,now:Date):Promise<unknown>
}
export class NetworkError extends Error {constructor(readonly code:string){super(code)}}
/**
 * Guest agents never start, receive or store meeting recordings or
 * transcripts (GNET-008). Recording belongs to the ScholarCal calendar
 * companion; a guest that asks is pointed there instead.
 */
export const RECORDING_METHODS:ReadonlySet<string>=new Set(['recording/start','recording/request','recording/get','transcript/get','transcripts/list','meeting/record'])
export function recordingViaCompanion(origin:string){
 return {code:'RECORDING_VIA_COMPANION',recording:false,
  message:'Warden guest agents cannot record meetings or read transcripts. Recording is done by the ScholarCal calendar companion: install it, sign in to ScholarCal, and connect Warden with a ScholarCal API key to ask the companion to record (the owner confirms each recording).',
  download_url:`${origin}/download`,tool:'request_companion_recording'}
}
/** GNET-001..007: no Supabase user session or calendar capabilities enter this service. */
export class GuestNetworkService {
 constructor(private readonly store:GuestNetworkStore,private readonly proof=new GuestProof(),private readonly origin='https://scholarcal.com'){}
 async handle(request:ProofRequest,now:Date,registrationBucket:string):Promise<unknown> {
  // Answered without touching storage or accepting any recording payload.
  if(RECORDING_METHODS.has(request.method))return recordingViaCompanion(this.origin)
  const schema=methods[request.method];if(!schema)throw new NetworkError('UNSUPPORTED_METHOD')
  const parsed=schema.safeParse(request.params);if(!parsed.success)throw new NetworkError('INVALID_PARAMETERS')
  let actor:string;try{actor=this.proof.verify(request,Math.floor(now.getTime()/1000))}catch{throw new NetworkError('INVALID_PROOF')}
  if(!await this.store.claim(actor,request.nonce,now,request.method==='network/register'?registrationBucket:null))throw new NetworkError('REPLAY')
  let params:unknown=parsed.data;let invitation:string|undefined
  if(request.method==='network/register')params={...parsed.data,publicKey:request.publicKey,registration:request}
  if(request.method==='pair/invite'){
   invitation=`agn1.${actor}.${randomBytes(32).toString('base64url')}`
   params={secretHash:createHash('sha256').update(invitation).digest('hex')}
  }
  if(request.method==='pair/accept')params={secretHash:createHash('sha256').update(parsed.data.invitation).digest('hex')}
  const result=await this.store.dispatch(actor,request.method,params,now)
  if(request.method==='pair/accept' && (result as {peerDid?:string})?.peerDid!==parsed.data.invitation.split('.')[1])throw new NetworkError('INVITE_UNAVAILABLE')
  return invitation?{...(result as object),invitation}:result
 }
}
