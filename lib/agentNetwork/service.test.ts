import { describe,expect,it } from 'vitest'
import { generateKeyPairSync,sign } from 'node:crypto'
import { GuestProof,identityId,proofBytes } from './proof'

function identity(){const key=generateKeyPairSync('ed25519');return {key,publicKey:key.publicKey.export({format:'jwk'}).x!}}
describe('guest proofs without ScholarCal accounts',()=>{
 it('binds method, payload, identity and timestamp',()=>{
  const {key,publicKey}=identity();const request={audience:'https://scholarcal.com',method:'network/register',publicKey,at:1000,nonce:'0123456789abcdef0123456789abcdef',params:{boxKey:'test'}}
  const proof={...request,signature:sign(null,proofBytes(request),key.privateKey).toString('base64url')}
  expect(new GuestProof().verify(proof,1000)).toBe(identityId(publicKey))
  expect(()=>new GuestProof().verify({...proof,audience:'https://other.invalid'},1000)).toThrow()
  expect(()=>new GuestProof().verify({...proof,method:'pair/invite'},1000)).toThrow()
  expect(()=>new GuestProof().verify({...proof,params:{boxKey:'other'}},1000)).toThrow()
  expect(()=>new GuestProof().verify(proof,1100)).toThrow()
 })
 it('never treats a different public key as the same agent',()=>{
  const a=identity(),b=identity();expect(identityId(a.publicKey)).not.toBe(identityId(b.publicKey))
 })
})

import {GuestNetworkService,type GuestNetworkStore} from './service'
import {createHash,randomBytes} from 'node:crypto'
class RecordingStore implements GuestNetworkStore {
 calls:Array<{did:string;method:string;params:any}>=[]
 acceptNonce=true
 async claim(){return this.acceptNonce}
 async dispatch(did:string,method:string,params:any){this.calls.push({did,method,params});return {id:'server-result',expiresAt:'soon'}}
}
function signed(method:string,params:unknown){const {key,publicKey}=identity();const request={audience:'https://scholarcal.com',method,params,publicKey,at:1000,nonce:randomBytes(16).toString('hex')};return {...request,signature:sign(null,proofBytes(request),key.privateKey).toString('base64url')}}
describe('guest-only service boundary',()=>{
 it('creates a copyable invitation but stores only its hash',async()=>{
  const store=new RecordingStore(),request=signed('pair/invite',{}),service=new GuestNetworkService(store)
  const result=await service.handle(request,new Date(1_000_000),'bucket') as any
  expect(result.invitation).toMatch(/^agn1\.did:agn:/)
  expect(store.calls[0].params.secretHash).toBe(createHash('sha256').update(result.invitation).digest('hex'))
  expect(JSON.stringify(store.calls)).not.toContain(result.invitation)
  expect(store.calls[0].did).toBe(identityId(request.publicKey))
 })
 it('rejects replay before performing the requested action',async()=>{
  const store=new RecordingStore();store.acceptNonce=false
  await expect(new GuestNetworkService(store).handle(signed('pair/invite',{}),new Date(1_000_000),'bucket')).rejects.toThrow('REPLAY')
  expect(store.calls).toHaveLength(0)
 })
 it('does not expose calendar actions through a guest proof',async()=>{
  const store=new RecordingStore()
  await expect(new GuestNetworkService(store).handle(signed('schedule_meeting',{}),new Date(1_000_000),'bucket')).rejects.toThrow('UNSUPPORTED_METHOD')
  expect(store.calls).toHaveLength(0)
 })
 it('refuses plaintext or extra fields in a message',async()=>{
  const store=new RecordingStore()
  await expect(new GuestNetworkService(store).handle(signed('message/send',{message:{messageId:'id',role:'user',parts:[{kind:'text',text:'private'}],metadata:{recipient:identityId(identity().publicKey)}}}),new Date(1_000_000),'bucket')).rejects.toThrow('INVALID_PARAMETERS')
  expect(store.calls).toHaveLength(0)
 })
})

describe('guest agents and meeting recording (GNET-008)',()=>{
 it('TC-GNET-REC-01: a guest asking to record or read transcripts is pointed to the ScholarCal companion, with no storage access',async()=>{
  for(const method of ['recording/start','recording/request','transcript/get','meeting/record']){
   const store=new RecordingStore()
   const result=await new GuestNetworkService(store,new GuestProof(),'https://scholarcal.com').handle(signed(method,{audio:'x'}),new Date(1_000_000),'bucket') as any
   expect(result).toMatchObject({code:'RECORDING_VIA_COMPANION',recording:false,download_url:'https://scholarcal.com/download',tool:'request_companion_recording'})
   expect(store.calls).toHaveLength(0)
  }
 })
})
