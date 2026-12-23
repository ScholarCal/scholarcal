'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { organizationRoleLabel, type UiOrganizationRole } from '@/lib/organizations/coreUi'

type Preview = { organization: string; email: string; matches: boolean; role: UiOrganizationRole }

export default function JoinOrganization({ token }: { token: string }) {
  const [preview, setPreview] = useState<Preview>()
  const [signedOut, setSignedOut] = useState(false)
  const [message, setMessage] = useState('Checking your invitation…')
  const [busy, setBusy] = useState(false)
  const signIn = `/auth/signin?returnTo=${encodeURIComponent('/join/org?token=' + token)}`

  const respond = useCallback(async (action: 'preview' | 'accept' | 'decline') => {
    setBusy(true)
    try {
      const response = await fetch('/api/organizations/respond', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action }),
      })
      if (response.status === 401) return setSignedOut(true)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      if (action === 'preview') {
        setPreview(data)
        setMessage('')
      } else {
        setPreview(undefined)
        setMessage(action === 'accept' ? 'You joined the organization.' : 'Invitation declined.')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load the invitation.')
    } finally {
      setBusy(false)
    }
  }, [token])

  useEffect(() => { void respond('preview') }, [respond])

  if (signedOut) return <>
    <p>Use the email address that received this invitation to join ScholarCal.</p>
    <Button asChild><a href={signIn}>Sign in or sign up</a></Button>
  </>
  if (preview && !preview.matches) return <>
    <p>This invitation is for <strong>{preview.email}</strong>. Sign in with that address to continue.</p>
    <Button onClick={async () => {
      const { error } = await createClient().auth.signOut({ scope: 'local' })
      if (error) setMessage(error.message)
      else window.location.assign(signIn)
    }}>Sign out</Button>
    {message && <p role="alert">{message}</p>}
  </>
  return <>
    {message && <p role="status">{message}</p>}
    {preview ? <>
      <p>Join <strong>{preview.organization}</strong> as {organizationRoleLabel(preview.role)} with {preview.email}?</p>
      <div className="flex gap-3">
        <Button disabled={busy} onClick={() => respond('accept')}>Accept</Button>
        <Button disabled={busy} variant="outline" onClick={() => respond('decline')}>Decline</Button>
      </div>
    </> : !busy && <a className="underline" href="/settings?tab=organizations">Open Organizations</a>}
  </>
}
