import { describe, expect, it } from 'vitest'
import {
  NEW_ACCOUNT_WINDOW_MS,
  ReferralService,
  normalizeReferralCode,
  randomReferralCode,
  type ReferralRepository,
} from './ReferralService'

class InMemoryReferralRepository implements ReferralRepository {
  codes = new Map<string, string>() // userId -> code
  referrals = new Map<string, string>() // referred -> referrer

  async findCodeForUser(userId: string) { return this.codes.get(userId) ?? null }
  async insertCode(userId: string, code: string) {
    if (this.codes.has(userId) || [...this.codes.values()].includes(code)) return false
    this.codes.set(userId, code)
    return true
  }
  async findUserForCode(code: string) {
    return [...this.codes.entries()].find(([, value]) => value === code)?.[0] ?? null
  }
  async hasBeenReferred(referred: string) { return this.referrals.has(referred) }
  async insertReferral(referrer: string, referred: string) {
    if (this.referrals.has(referred)) return false
    this.referrals.set(referred, referrer)
    return true
  }
  async countReferrals(referrer: string) {
    return [...this.referrals.values()].filter((value) => value === referrer).length
  }
}

const NOW = Date.parse('2026-09-15T12:00:00Z')
const justNow = new Date(NOW - 60_000).toISOString()

function setup(codes: string[] = ['ABCDEFGH']) {
  const repository = new InMemoryReferralRepository()
  let index = 0
  const service = new ReferralService(repository, () => codes[Math.min(index++, codes.length - 1)], () => NOW)
  return { repository, service }
}

describe('ReferralService', () => {
  it('TC-REF-01: creates a code once and returns the same one afterwards', async () => {
    const { service } = setup(['ABCDEFGH', 'JKMNPQRS'])
    expect(await service.getOrCreateCode('u1')).toBe('ABCDEFGH')
    expect(await service.getOrCreateCode('u1')).toBe('ABCDEFGH')
  })

  it('TC-REF-02: retries with a new code on collision', async () => {
    const { repository, service } = setup(['ABCDEFGH', 'JKMNPQRS'])
    repository.codes.set('someone-else', 'ABCDEFGH')
    expect(await service.getOrCreateCode('u1')).toBe('JKMNPQRS')
  })

  it('TC-REF-03: credits a brand-new account to the code owner', async () => {
    const { repository, service } = setup()
    const code = await service.getOrCreateCode('referrer')
    expect(await service.attribute(code.toLowerCase(), { id: 'new', createdAt: justNow })).toBe('attributed')
    expect(await service.joinedCount('referrer')).toBe(1)
    expect(repository.referrals.get('new')).toBe('referrer')
  })

  it('TC-REF-04: ignores self-referral, unknown and malformed codes', async () => {
    const { service } = setup()
    const code = await service.getOrCreateCode('referrer')
    expect(await service.attribute(code, { id: 'referrer', createdAt: justNow })).toBe('self_referral')
    expect(await service.attribute('ZZZZZZZZ', { id: 'new', createdAt: justNow })).toBe('unknown_code')
    expect(await service.attribute('<script>', { id: 'new', createdAt: justNow })).toBe('invalid_code')
    expect(await service.attribute(null, { id: 'new', createdAt: justNow })).toBe('invalid_code')
  })

  it('TC-REF-05: credits a person only once', async () => {
    const { service } = setup(['ABCDEFGH', 'JKMNPQRS'])
    const first = await service.getOrCreateCode('first')
    const second = await service.getOrCreateCode('second')
    expect(await service.attribute(first, { id: 'new', createdAt: justNow })).toBe('attributed')
    expect(await service.attribute(second, { id: 'new', createdAt: justNow })).toBe('already_referred')
    expect(await service.joinedCount('second')).toBe(0)
  })

  it('TC-REF-06: an existing account signing in through a link is not credited', async () => {
    const { service } = setup()
    const code = await service.getOrCreateCode('referrer')
    const old = new Date(NOW - NEW_ACCOUNT_WINDOW_MS - 1).toISOString()
    expect(await service.attribute(code, { id: 'veteran', createdAt: old })).toBe('existing_account')
    expect(await service.attribute(code, { id: 'veteran', createdAt: null })).toBe('existing_account')
  })

  it('TC-REF-07: generated codes are readable and round-trip through normalisation', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = randomReferralCode()
      expect(normalizeReferralCode(` ${code.toLowerCase()} `)).toBe(code)
      expect(code).not.toMatch(/[01OIL]/)
    }
  })
})
