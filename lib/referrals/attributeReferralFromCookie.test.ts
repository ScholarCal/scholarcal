import { describe, expect, it, vi } from 'vitest'
import { attributeReferralFromCookie } from './attributeReferralFromCookie'
import type { ReferralService } from './ReferralService'

function jar(value?: string) {
  return { get: vi.fn(() => (value ? { value } : undefined)), set: vi.fn() }
}

const user = { id: 'new-user', created_at: '2026-09-15T12:00:00Z' }

describe('attributeReferralFromCookie', () => {
  it('TC-REF-12: does nothing without a cookie', async () => {
    const service = vi.fn()
    expect(await attributeReferralFromCookie(jar(), user, service)).toBe('no_cookie')
    expect(service).not.toHaveBeenCalled()
  })

  it('TC-REF-13: attributes and clears the cookie', async () => {
    const cookies = jar('ABCDEFGH')
    const attribute = vi.fn().mockResolvedValue('attributed')
    const outcome = await attributeReferralFromCookie(
      cookies,
      user,
      () => ({ attribute }) as unknown as ReferralService,
    )
    expect(outcome).toBe('attributed')
    expect(attribute).toHaveBeenCalledWith('ABCDEFGH', { id: 'new-user', createdAt: user.created_at })
    expect(cookies.set).toHaveBeenCalledWith('sc_ref', '', { path: '/', maxAge: 0 })
  })

  it('TC-REF-14: swallows a failure so sign-in continues', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const cookies = jar('ABCDEFGH')
    const outcome = await attributeReferralFromCookie(cookies, user, () => {
      throw new Error('Supabase service role is not configured')
    })
    expect(outcome).toBe('failed')
    expect(cookies.set).toHaveBeenCalled()
    warn.mockRestore()
  })
})
