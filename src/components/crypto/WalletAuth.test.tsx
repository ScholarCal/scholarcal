/**
 * TC-WAL-003-04  sign-in and Settings render both wallet buttons with no wallet installed
 * TC-WAL-003-05  a missing Phantom opens Phantom's browser on a phone, explains install on a computer
 * TC-WAL-003-06  the iPhone sign-in screen offers Phantom and MetaMask
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { WalletAuth, walletReachable } from './WalletAuth'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {} }) }))

afterEach(() => vi.unstubAllGlobals())

describe('WAL-003 wallet sign-in is always offered', () => {
  it('TC-WAL-003-04: both chains render without any wallet extension', () => {
    const signIn = renderToStaticMarkup(<WalletAuth buttonClassName="match-oauth" />)
    expect(signIn).toContain('Sign in with Ethereum wallet')
    expect(signIn).toContain('Sign in with Solana wallet')
    expect(signIn).toContain('class="match-oauth"')
    const settings = renderToStaticMarkup(<WalletAuth link />)
    expect(settings).toContain('Link wallet with Ethereum wallet')
    expect(settings).toContain('Link wallet with Solana wallet')
    expect(renderToStaticMarkup(<WalletAuth handoff />)).not.toContain('wallet</button>')
  })

  it('TC-WAL-003-05: Ethereum always proceeds (MetaMask Connect); a missing Phantom is routed', () => {
    vi.stubGlobal('window', {})
    expect(walletReachable('ethereum')).toBe(true)
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    expect(() => walletReachable('solana')).toThrow('phantom.com/download')
    const location = { href: 'https://scholarcal.com/auth/signin', origin: 'https://scholarcal.com' }
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)' })
    vi.stubGlobal('location', location)
    expect(walletReachable('solana')).toBe(false)
    expect(location.href).toBe(
      'https://phantom.app/ul/browse/https%3A%2F%2Fscholarcal.com%2Fauth%2Fsignin?ref=https%3A%2F%2Fscholarcal.com'
    )
  })

  it('TC-WAL-003-06: the iPhone sign-in screen and web sign-in page list wallets with the other logins', () => {
    const phone = readFileSync('mobile/src/components/SignIn.tsx', 'utf8')
    expect(phone).toContain('Continue with Phantom')
    expect(phone).toContain('Continue with MetaMask')
    const web = readFileSync('app/auth/signin/page.tsx', 'utf8')
    expect(web).toMatch(/<WalletAuth buttonClassName=/)
  })

  it('TC-WAL-003-08: the privacy page names MetaMask Connect and carries the ConsenSys notice', () => {
    const privacy = readFileSync('app/(marketing)/privacy/page.tsx', 'utf8')
    expect(privacy).toContain('MetaMask (ConsenSys)')
    expect(privacy).toContain('copyright of ConsenSys Software Inc.')
  })
})
