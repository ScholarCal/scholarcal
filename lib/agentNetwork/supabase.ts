import type {SupabaseClient} from '@supabase/supabase-js'
import {NetworkError,type GuestNetworkStore} from './service'

export class SupabaseGuestNetworkStore implements GuestNetworkStore {
 constructor(private readonly db:SupabaseClient){}
 private failure(message:string):never {
  const known=['RATE_LIMIT','IDENTITY_CONFLICT','NOT_REGISTERED','PAIR_LIMIT','INVITE_UNAVAILABLE','SELF_PAIR','PAIR_UNAVAILABLE','PAIR_NOT_APPROVABLE','NOT_PAIRED','IDEMPOTENCY_CONFLICT','MESSAGE_UNAVAILABLE','UNSUPPORTED_METHOD']
  throw new NetworkError(known.find(code=>message.includes(code)) ?? 'SERVICE_UNAVAILABLE')
 }
 async claim(did:string,nonce:string,now:Date,registrationBucket:string|null):Promise<boolean>{
  const{data,error}=await this.db.rpc('agn_claim_nonce',{p_did:did,p_nonce:nonce,p_now:now.toISOString(),p_registration_bucket:registrationBucket})
  if(error)this.failure(error.message);return data===true
 }
 async dispatch(did:string,method:string,params:unknown,now:Date):Promise<unknown>{
  const{data,error}=await this.db.rpc('agn_dispatch',{p_agent:did,p_method:method,p_params:params,p_now:now.toISOString()})
  if(error)this.failure(error.message);return data
 }
}
