import {createHash,createPublicKey,verify} from 'node:crypto'

export type ProofRequest={audience:string;method:string;publicKey:string;at:number;nonce:string;params:unknown;signature:string}
export function canonical(value:unknown):string {
 if(value===null || typeof value==='string' || typeof value==='boolean')return JSON.stringify(value)
 if(typeof value==='number' && Number.isSafeInteger(value))return String(value)
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 if(typeof value==='object' && value!==null)return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical((value as Record<string,unknown>)[key])).join(',')+'}'
 throw new Error('INVALID_JSON_VALUE')
}
export function identityId(publicKey:string):string {return 'did:agn:'+createHash('sha256').update(Buffer.from(publicKey,'base64url')).digest('base64url')}
export function proofBytes(request:Omit<ProofRequest,'signature'>):Buffer {
 const digest=createHash('sha256').update(canonical(request.params)).digest('hex')
 return Buffer.from(['warden-network-v1',request.audience,request.method,request.publicKey,String(request.at),request.nonce,digest].join('\n'))
}
/** GNET-002: a self-owned identity does not imply calendar/account authority. */
export class GuestProof {
 constructor(private readonly audience="https://scholarcal.com"){}
 verify(request:ProofRequest,now:number):string {
  if(request.audience!==this.audience)throw new Error('INVALID_AUDIENCE')
  if(!/^[A-Za-z0-9_-]{43}$/.test(request.publicKey) || Buffer.from(request.publicKey,'base64url').length!==32 || !/^[A-Za-z0-9_-]{86}$/.test(request.signature) || !/^[a-f0-9]{32}$/.test(request.nonce) || !Number.isSafeInteger(request.at) || Math.abs(request.at-now)>60)throw new Error('INVALID_PROOF')
  const key=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:request.publicKey},format:'jwk'})
  if(!verify(null,proofBytes(request),key,Buffer.from(request.signature,'base64url')))throw new Error('INVALID_PROOF')
  return identityId(request.publicKey)
 }
}
