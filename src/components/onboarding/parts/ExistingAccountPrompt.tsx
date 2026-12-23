'use client'

import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/providers/AuthProvider'
import { PROVIDER_NAMES } from '@/lib/auth/signinErrors'
import { SIGN_IN_METHODS_PATH, newAccountProvider } from '@/lib/auth/signInMethods'

/**
 * SEC-016: someone who already has ScholarCal and tried a new login lands in a
 * second, empty account that now owns that login. It cannot be connected to the
 * first account until this one is gone, so offer exactly that, with a confirm.
 */
export function ExistingAccountPrompt({ user }: { user: User | null }) {
  const { signOut } = useAuth()
  const provider = newAccountProvider(user)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!provider) return null
  const name = PROVIDER_NAMES[provider]

  async function removeNewAccount() {
    setBusy(true)
    setError('')
    const response = await fetch('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ confirmation: 'DELETE' }),
    }).catch(() => null)
    if (!response?.ok) {
      setBusy(false)
      setError('The new account could not be deleted. Nothing changed. Please try again.')
      return
    }
    // The account is gone either way; a failed sign-out must not strand them here.
    await signOut().catch(() => undefined)
    window.location.assign(`/auth/signin?returnTo=${encodeURIComponent(SIGN_IN_METHODS_PATH)}`)
  }

  return (
    <div className="mt-4 rounded-lg border p-3 text-xs">
      <p>Already use ScholarCal? Sign in the usual way and connect {name} in Settings.</p>
      {!confirming ? (
        <button type="button" className="mt-1 underline" onClick={() => setConfirming(true)}>
          Use my existing account
        </button>
      ) : (
        <div className="mt-2 space-y-2">
          <p>
            {name} just made a new account. To use {name} with your existing one, this new account must be deleted
            first, along with anything you added to it. This cannot be undone. Your existing account is not touched.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Keep new account
            </Button>
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void removeNewAccount()}>
              {busy ? 'Deleting…' : 'Delete new account'}
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}
