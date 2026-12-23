'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import type { UserIdentity } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { getOAuthProviderAuthorizationOptions, type SignInProviderId } from '@/lib/auth/signinProviders'
import {
  SIGN_IN_METHODS_PATH,
  buildLinkCallbackUrl,
  describeLinkFailure,
  describeLinkResult,
  listSignInMethods,
  type SignInMethod,
} from '@/lib/auth/signInMethods'

type Notice = { ok: boolean; message: string }
type Account = { identities: UserIdentity[]; email: string | undefined }

/** SEC-016: connect more than one login to this account. Calendars are connected separately. */
export function SignInMethods() {
  const searchParams = useSearchParams()
  const supabase = useMemo(() => createClient(), [])
  const [account, setAccount] = useState<Account | null>(null)
  const [busy, setBusy] = useState<SignInProviderId | null>(null)
  const [notice, setNotice] = useState<Notice | null>(() => describeLinkResult(searchParams))

  const load = useCallback(async (): Promise<Account> => {
    const { data, error } = await supabase.auth.getUser()
    if (error) throw error
    const next = { identities: data.user.identities ?? [], email: data.user.email }
    setAccount(next)
    return next
  }, [supabase])

  useEffect(() => {
    // The outcome is shown once; a reload or a shared link should not repeat it.
    if (describeLinkResult(new URLSearchParams(window.location.search))) {
      window.history.replaceState(null, '', SIGN_IN_METHODS_PATH)
    }
    load().catch(() => setNotice({ ok: false, message: 'Could not load your sign-in methods. Reload to try again.' }))
  }, [load])

  async function connect(method: SignInMethod) {
    setBusy(method.id)
    setNotice(null)
    // On success this leaves for the provider's page.
    const { error } = await supabase.auth.linkIdentity({
      provider: method.id,
      options: {
        redirectTo: buildLinkCallbackUrl(window.location.origin, method.id),
        ...getOAuthProviderAuthorizationOptions(method.id),
      },
    })
    if (error) {
      setNotice({ ok: false, message: describeLinkFailure(method.id, error.code, error.message) })
      setBusy(null)
    }
  }

  async function disconnect(method: SignInMethod) {
    setBusy(method.id)
    setNotice(null)
    try {
      // Another tab may have removed a login since this list was drawn.
      const fresh = await load()
      const current = listSignInMethods(fresh.identities, fresh.email).find(item => item.id === method.id)
      if (!current?.identity) return
      if (!current.canDisconnect) {
        setNotice({ ok: false, message: `${method.name} is your only way to sign in. Connect another login first.` })
        return
      }
      const { error } = await supabase.auth.unlinkIdentity(current.identity)
      if (error) throw error
      await load()
      setNotice({ ok: true, message: `${method.name} is disconnected. It no longer opens this account.` })
    } catch {
      setNotice({ ok: false, message: `${method.name} could not be disconnected. Please try again.` })
    } finally {
      setBusy(null)
    }
  }

  return (
    <SignInMethodList
      methods={account ? listSignInMethods(account.identities, account.email) : []}
      busy={busy}
      notice={notice}
      onConnect={method => void connect(method)}
      onDisconnect={method => void disconnect(method)}
    />
  )
}

export function SignInMethodList({ methods, busy, notice, onConnect, onDisconnect }: {
  methods: SignInMethod[]
  busy: SignInProviderId | null
  notice: Notice | null
  onConnect: (method: SignInMethod) => void
  onDisconnect: (method: SignInMethod) => void
}) {
  return (
    <section aria-labelledby="sign-in-methods" className="space-y-3">
      <div>
        <h3 id="sign-in-methods" className="font-semibold">Sign-in methods</h3>
        <p className="text-xs text-muted-foreground">
          Every login you connect opens this same account and its events. This does not change which calendars sync.
        </p>
      </div>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={`text-sm ${notice.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
          {notice.message}
        </p>
      )}
      {methods.map(method => (
        <div key={method.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p className="font-medium">{method.name}</p>
            <p className="break-words text-xs text-muted-foreground">
              {method.identity ? method.email ?? 'Connected' : 'Not connected'}
              {method.identity && !method.canDisconnect ? ' · Your only login here, so it stays connected' : ''}
            </p>
          </div>
          {!method.identity ? (
            <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => onConnect(method)}>
              {busy === method.id ? 'Opening…' : `Connect ${method.name}`}
            </Button>
          ) : method.canDisconnect ? (
            <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => onDisconnect(method)}>
              {busy === method.id ? 'Disconnecting…' : `Disconnect ${method.name}`}
            </Button>
          ) : null}
        </div>
      ))}
    </section>
  )
}
