import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const getPublicReferrerName = vi.hoisted(() => vi.fn())
vi.mock('@/lib/referrals/publicReferral', () => ({ getPublicReferrerName }))

import { GET } from './route'

function call(code: string) {
  return GET(new NextRequest(`https://scholarcal.com/r/${code}`), { params: Promise.resolve({ code }) })
}

describe('GET /r/[code]', () => {
  beforeEach(() => vi.clearAllMocks())

  it('TC-REF-10: remembers a valid code and serves a personalized preview before sign-in', async () => {
    getPublicReferrerName.mockResolvedValue('Ethan')
    const response = await call('abcdefgh')
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('Join me on ScholarCal')
    expect(html).toContain('Ethan invited you')
    expect(html).toContain('location.replace("https://scholarcal.com/auth/signin")')
    const cookie = response.cookies.get('sc_ref')
    expect(cookie?.value).toBe('ABCDEFGH')
    expect(cookie?.httpOnly).toBe(true)
  })

  it('TC-REF-11: still offers sign-in for a malformed code, without setting a cookie', async () => {
    const response = await call('not-a-code!')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Continue to ScholarCal')
    expect(response.cookies.get('sc_ref')).toBeUndefined()
    expect(getPublicReferrerName).not.toHaveBeenCalled()
  })
})
