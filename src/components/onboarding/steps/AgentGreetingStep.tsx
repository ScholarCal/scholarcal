'use client'

import { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/providers/AuthProvider'
import { resolveUserDisplayName } from '@/lib/auth/authUser'
import { WalkthroughCard, type ScreenStepProps } from '../WalkthroughCard'
import { ExistingAccountPrompt } from '../parts/ExistingAccountPrompt'
import { BirthdayFields, birthdayInputState } from '../parts/BirthdayFields'

/**
 * Screen 1, "Hi, I'm your agent": what to call the person, plus an optional
 * birthday with sharing on, and one Continue. Replaces the old name and
 * birthday steps.
 */
export function AgentGreetingStep({ nav }: ScreenStepProps) {
  const { user } = useAuth()
  const provided = user ? resolveUserDisplayName(user) : ''
  const [name, setName] = useState(provided === 'ScholarCal User' ? '' : provided)
  const [birthday, setBirthday] = useState('')
  const [savedBirthday, setSavedBirthday] = useState<string | null>(null)
  const [share, setShare] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A replay (or a second visit after an OAuth round trip) shows what is saved.
  useEffect(() => {
    let cancelled = false
    fetch('/api/settings', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body) return
        const settings = body.settings ?? body
        if (typeof settings.birthday === 'string') {
          setBirthday(settings.birthday)
          setSavedBirthday(settings.birthday)
        }
        if (typeof settings.share_birthday_with_contacts === 'boolean') setShare(settings.share_birthday_with_contacts)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  const birthdayState = birthdayInputState(birthday)

  const saveAndContinue = async () => {
    if (birthdayState === 'invalid') {
      setError('Enter your birthday as a real date in the past, or leave it empty.')
      return
    }
    setSaving(true)
    setError(null)
    const trimmed = name.trim()
    if (trimmed && trimmed !== provided) {
      // Same fields the greeting, invitations, and agent signatures read from.
      // Best-effort: losing a name is better than stalling the intro.
      await createClient().auth.updateUser({
        data: { full_name: trimmed, name: trimmed, display_name: trimmed },
      }).catch(() => undefined)
    }
    if (birthdayState === 'valid' && birthday !== savedBirthday) {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ birthday, share_birthday_with_contacts: share }),
      }).catch(() => null)
      if (!response?.ok) {
        setSaving(false)
        setError('Could not save your birthday. Try again, or clear it to add it later.')
        return
      }
    }
    setSaving(false)
    nav.complete()
  }

  return (
    <WalkthroughCard
      nav={nav}
      icon={<Bot className="h-5 w-5" />}
      title="Hi, I'm your agent"
      subtitle="I schedule events, draft emails and set reminders for you. First, what should I call you?"
      onPrimary={() => void saveAndContinue()}
      primaryBusy={saving}
      primaryDisabled={birthdayState === 'invalid'}
    >
      <label className="block text-sm font-medium" htmlFor="walkthrough-name">Your name</label>
      <Input
        id="walkthrough-name"
        className="mt-1.5"
        value={name}
        placeholder="Your name"
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') void saveAndContinue() }}
      />

      <div className="mt-4">
        <BirthdayFields
          id="walkthrough-birthday"
          birthday={birthday}
          share={share}
          optional
          onBirthday={(value) => { setBirthday(value); setError(null) }}
          onShare={setShare}
        />
      </div>
      <ExistingAccountPrompt user={user} />
      {error ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </WalkthroughCard>
  )
}
