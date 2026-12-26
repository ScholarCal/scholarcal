import { afterEach, expect, it, vi } from 'vitest'
import { termsInput, normalize, termsHash } from '../terms'
import { config, rewardMatches } from './config'
import { units, displayAmount } from './reward'

const token = '0x' + '1'.repeat(40),
  board = '0x' + '2'.repeat(40)
const request_id = '11111111-1111-4111-8111-111111111111'
const reward = { amount: '2000000', token, board, chain_id: 84532 as const, request_id }
const input = { task: 'Review a draft', deliverable: 'Notes', return_method: 'report_text' }
afterEach(() => vi.unstubAllEnvs())

it('TCT-027 binds the reward without changing legacy signed bytes', () => {
  const make = (value: unknown) => normalize(termsInput.parse(value), 0)
  const old = make(input)
  expect(Object.keys(old)).toHaveLength(8)
  expect(old).not.toHaveProperty('reward')
  const offer = make({ ...input, reward })
  expect(offer.reward_credits).toBeNull()
  expect(termsHash(offer)).not.toBe(termsHash(old))
  expect(termsHash(offer)).not.toBe(termsHash({ ...offer, reward: { ...reward, amount: '1' } }))
  for (const bad of [
    { chain_id: 1 },
    { amount: 2 },
    { amount: '01' },
    { amount: '0' },
    { amount: String(2n ** 96n) },
    { payee: token },
    { token: '0x1234' },
  ])
    expect(() => make({ ...input, reward: { ...reward, ...bad } })).toThrow()
})
it('uses integer micro-USDC without rounding', () => {
  expect(units('2')).toBe('2000000')
  expect(units('0.000001')).toBe('1')
  expect(displayAmount('2123400')).toBe('2.1234')
  for (const bad of ['2.0000001', '1e6', '0', '-1', 'Infinity', ' 2', '9999999999999999999999999'])
    expect(units(bad)).toBeNull()
})
it('TCT-026 requires explicit enablement, both owners and valid server configuration', () => {
  vi.stubEnv('BASE_SEPOLIA_RPC_URL', 'https://private.invalid/secret')
  vi.stubEnv('JOBBOARD_ADDRESS', board)
  vi.stubEnv('ESCROW_TOKEN_ADDRESS', token)
  vi.stubEnv('CONTRACTS_TESTNET_USER_IDS', 'a, b')
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', '1')
  expect(config('a', 'b')).toBeNull()
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'true')
  expect(config('a', 'c')).toBeNull()
  expect(rewardMatches(reward, request_id, config('a', 'b'))).toBe(true)
  expect(rewardMatches(reward, 'other', config('a', 'b'))).toBe(false)
  vi.stubEnv('JOBBOARD_ADDRESS', token)
  expect(config('a', 'b')).toBeNull()
  vi.stubEnv('JOBBOARD_ADDRESS', board)
  vi.stubEnv('BASE_SEPOLIA_RPC_URL', 'http://unsafe.invalid')
  expect(config('a', 'b')).toBeNull()
})
