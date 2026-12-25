import { expect, it, vi } from 'vitest'
import { generateClawKeypair, signBytes } from '../claw/keys'
import { normalize, termsInput, signingBytes, termsHash } from './terms'
import { ownerSignature } from './signing'
import { signedAction } from '../../mobile/src/lib/contracts'
import type { Detail } from '../../src/components/contracts/ContractDetail'
const a = '11111111-1111-4111-8111-111111111111',
  b = '22222222-2222-4222-8222-222222222222'
const terms = normalize(
  termsInput.parse({ task: 'Summarize α', deliverable: 'A review', return_method: 'report_text' }),
  Date.now()
)
const c: Detail = {
  id: a,
  contract_request_id: b,
  current_version: 1,
  revision: 3,
  state: 'offered',
  sender_user_id: a,
  recipient_user_id: b,
  versions: [{ terms, terms_hash: termsHash(terms), author_user_id: a }],
  events: [],
}
it('TCT-005/013 iPhone signs the exact published terms, acceptance and next counter version', async () => {
  const pair = generateClawKeypair()
  const register = vi.fn()
  const sign = vi.fn(async ({ message }: { message: string }) => ({
    signature: signBytes(new TextEncoder().encode(message), pair),
    key_id: a,
    public_key: pair.publicKey,
    registration: 'registration',
  }))
  const counter = { ...terms, task: 'Review code', reward_credits: 15 }
  const schedule = { calendar_id: b, starts_at: '2099-01-01T00:00:00.000Z', duration_minutes: 30 }
  for (const body of [
    { draft_id: a },
    { action: 'accept' },
    { action: 'accept', schedule },
    { action: 'counter', terms: counter },
  ]) {
    const result = await signedAction(c, body.draft_id ? a : b, body, sign, register)
    expect(result).toMatchObject(body)
    const bytes = signingBytes(b, a, b, body.terms ? 2 : 1, termsHash(body.terms || terms))
    expect(
      ownerSignature(
        bytes,
        { key_id: a, public_key: pair.publicKey, platform: 'iphone' },
        result.owner_proof as any
      ).platform
    ).toBe('iphone')
  }
  expect(register).toHaveBeenCalledWith({ key_id: a, public_key: pair.publicKey, registration: 'registration' })
  await expect(
    signedAction(
      { ...c, versions: [{ ...c.versions[0], terms_hash: 'bad' }] },
      b,
      { action: 'accept' },
      sign,
      register
    )
  ).rejects.toThrow('terms changed')
  await expect(
    signedAction(c, b, { action: 'accept' }, sign, async () => {
      throw new Error('revoked')
    })
  ).rejects.toThrow('revoked')
})
