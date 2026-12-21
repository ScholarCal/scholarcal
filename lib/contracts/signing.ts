import { signBytes, verifyBytes } from '@/lib/claw/keys'
import { ContractError } from './terms'

export type OwnerProof = { key_id: string; signature: string }
export type SigningKey = {
  key_id: string
  public_key: string
  private_key?: string
  platform: 'server' | 'iphone'
}
export interface IPhoneVerifier {
  verify(data: Uint8Array, signature: string, publicKey: string): boolean
}
// Registration and key custody on iPhone are a separate client job. Never
// fall back to server signing when a supplied proof is missing/invalid.
const iphone: IPhoneVerifier = { verify: verifyBytes }
export function ownerSignature(
  bytes: Uint8Array,
  key: SigningKey | null,
  proof?: OwnerProof,
  verifier = iphone
) {
  if (!key) throw new ContractError('SIGNING_KEY_UNAVAILABLE', 409)
  const { key_id, public_key, platform } = key
  if (proof) {
    if (
      platform !== 'iphone' ||
      key_id !== proof.key_id ||
      !verifier.verify(bytes, proof.signature, public_key)
    )
      throw new ContractError('INVALID_SIGNATURE', 403)
    return { key_id, public_key, platform, kind: 'owner', signature: proof.signature }
  }
  if (platform !== 'server' || !key.private_key) throw new ContractError('SIGNING_KEY_UNAVAILABLE', 409)
  const signature = signBytes(bytes, { publicKey: public_key, privateKey: key.private_key })
  if (!verifyBytes(bytes, signature, public_key)) throw new ContractError('INVALID_SIGNATURE', 403)
  return { key_id, public_key, platform, kind: 'owner', signature }
}
