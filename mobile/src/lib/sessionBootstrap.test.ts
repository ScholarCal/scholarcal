import { readFileSync } from 'node:fs'
import path from 'node:path'
import { AuthApiError, AuthRetryableFetchError, type AuthChangeEvent, type Session } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { classifyRefresh, isTransientAuthError, startSessionBootstrap, type BootstrapState } from './sessionBootstrap'

const session = { access_token: 'at', refresh_token: 'rt', user: { id: 'u1' } } as unknown as Session
const offline = () => new AuthRetryableFetchError('Load failed', 0)
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function harness(results: Array<{ data: { session: Session | null }; error?: unknown }>) {
  const states: BootstrapState[] = []
  let listener: ((event: AuthChangeEvent, s: Session | null) => void) | null = null
  const getSession = vi.fn(async () => results.shift() ?? { data: { session: null } })
  let release: (() => void) | null = null
  const stop = startSessionBootstrap({
    getSession,
    onAuthStateChange: (callback) => { listener = callback; return { unsubscribe: () => { listener = null } } },
    publish: (state) => states.push(state),
    wait: () => new Promise<void>((resolve) => { release = resolve }),
  })
  return {
    states, getSession, stop,
    emit: (event: AuthChangeEvent, s: Session | null) => listener?.(event, s),
    next: async () => { release?.(); release = null; await flush() },
  }
}

describe('IOS-017 a closed app reopens signed in', () => {
  it('TC-IOS-017-01: a launch refresh that fails on the network never shows the sign-in screen', async () => {
    const h = harness([{ data: { session: null }, error: offline() }, { data: { session } }])
    h.emit('INITIAL_SESSION', null)
    await flush()
    expect(h.states).toEqual([{ session: null, loading: true, reconnecting: true }])
    await h.next()
    expect(h.states.at(-1)).toEqual({ session, loading: false, reconnecting: false })
    expect(h.states.some((state) => !state.loading && !state.session)).toBe(false)
  })

  it('TC-IOS-017-02: the background refresh landing while it waits restores the session', async () => {
    const h = harness([{ data: { session: null }, error: offline() }])
    await flush()
    h.emit('TOKEN_REFRESHED', session)
    await h.next()
    expect(h.states.at(-1)).toEqual({ session, loading: false, reconnecting: false })
    expect(h.getSession).toHaveBeenCalledTimes(1)
  })

  it('TC-IOS-017-03: a late launch result cannot overwrite a sign-in that already happened', async () => {
    let resolveLaunch!: (value: { data: { session: Session | null }; error?: unknown }) => void
    const states: BootstrapState[] = []
    let listener: ((event: AuthChangeEvent, s: Session | null) => void) | null = null
    startSessionBootstrap({
      getSession: () => new Promise((resolve) => { resolveLaunch = resolve }),
      onAuthStateChange: (callback) => { listener = callback; return { unsubscribe: () => undefined } },
      publish: (state) => states.push(state),
      wait: async () => undefined,
    })
    listener!('SIGNED_IN', session)
    resolveLaunch({ data: { session: null } })
    await flush()
    expect(states).toEqual([{ session, loading: false, reconnecting: false }])
  })

  it('TC-IOS-017-04: no stored session, or a rejected one, still shows the sign-in screen', async () => {
    const none = harness([{ data: { session: null } }])
    await flush()
    expect(none.states).toEqual([{ session: null, loading: false, reconnecting: false }])
    const dead = harness([{ data: { session: null }, error: new AuthApiError('Invalid Refresh Token: Refresh Token Not Found', 400, 'refresh_token_not_found') }])
    await flush()
    expect(dead.states).toEqual([{ session: null, loading: false, reconnecting: false }])
    dead.emit('SIGNED_OUT', null)
    expect(dead.states.at(-1)).toEqual({ session: null, loading: false, reconnecting: false })
  })

  it('TC-IOS-017-05: only network-shaped failures count as transient', () => {
    expect(isTransientAuthError(offline())).toBe(true)
    expect(isTransientAuthError(new TypeError('Load failed'))).toBe(true)
    expect(isTransientAuthError({ status: 503 })).toBe(true)
    expect(isTransientAuthError(new AuthApiError('Invalid Refresh Token: Already Used', 400, 'refresh_token_already_used'))).toBe(false)
    expect(isTransientAuthError(null)).toBe(false)
    expect(classifyRefresh({ session })).toBe('refreshed')
    expect(classifyRefresh({ session: null, error: offline() })).toBe('transient')
    expect(classifyRefresh({ session: null, error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found') })).toBe('dead')
  })

  it('TC-IOS-017-06: the app reads its sign-in state from the bootstrap', () => {
    const context = readFileSync(path.resolve(__dirname, '../AuthContext.tsx'), 'utf8')
    expect(context).toContain('startSessionBootstrap({')
    // The old wiring took any null getSession() result, and INITIAL_SESSION(null), as signed out.
    expect(context).not.toMatch(/getSession\(\)\.then/)
  })
})
