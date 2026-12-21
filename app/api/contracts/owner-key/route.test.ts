import { expect, it, vi } from 'vitest'
import { generateClawKeypair, signBytes } from '@/lib/claw/keys'
import { POST } from './route'
const { session, rpc } = vi.hoisted(() => ({ session: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: session }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))
it('TCT-005 registration binds key possession to the signed-in owner and rejects revoked ids', async () => {
  const pair = generateClawKeypair(),
    id = '11111111-1111-4111-8111-111111111111'
  const proof = signBytes(
    new TextEncoder().encode(['SCHOLARCAL-OWNER-KEY-V1', id, id, pair.publicKey].join('\n')),
    pair
  )
  const request = () =>
    new Request('https://example.invalid/api/contracts/owner-key', {
      method: 'POST',
      body: JSON.stringify({ key_id: id, public_key: pair.publicKey, registration: proof }),
    })
  session
    .mockResolvedValueOnce({ authMode: 'api_key', user: { id } })
    .mockResolvedValueOnce({ authMode: 'bearer', user: { id: 'other' } })
    .mockResolvedValue({ authMode: 'bearer', user: { id } })
  expect((await POST(request())).status).toBe(401)
  expect((await POST(request())).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false })
  expect((await POST(request())).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('contract_register_iphone', {
    p_user: id,
    p_key: id,
    p_public: pair.publicKey,
  })
  expect((await POST(request())).status).toBe(409)
})
