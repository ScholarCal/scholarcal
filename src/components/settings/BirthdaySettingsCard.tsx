'use client'

import { useEffect, useState } from 'react'
import { Cake, Loader2 } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { BirthdayFields, birthdayInputState } from '@/components/onboarding/parts/BirthdayFields'
import { GETTING_STARTED_CHANGED_EVENT, dispatchWalkthroughEvent } from '@/lib/onboarding/walkthrough/events'

/**
 * Settings → General → Birthday. Same `user_settings.birthday` and
 * `share_birthday_with_contacts` the intro's first screen writes; before this
 * the intro was the only place to set them. Clearing the date removes it.
 */
export function BirthdaySettingsCard() {
  const [birthday, setBirthday] = useState('')
  const [saved, setSaved] = useState<{ birthday: string; share: boolean } | null>(null)
  const [share, setShare] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/settings', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body) return
        const settings = body.settings ?? body
        const b = typeof settings.birthday === 'string' ? settings.birthday : ''
        const sh = settings.share_birthday_with_contacts !== false
        setBirthday(b)
        setShare(sh)
        setSaved({ birthday: b, share: sh })
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  const state = birthdayInputState(birthday)
  const dirty = saved !== null && (saved.birthday !== birthday || saved.share !== share)

  const save = async () => {
    setSaving(true)
    setMessage(null)
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ birthday: birthday || null, share_birthday_with_contacts: share }),
    }).catch(() => null)
    setSaving(false)
    if (res?.ok) {
      setSaved({ birthday, share })
      setMessage('Saved.')
      dispatchWalkthroughEvent(GETTING_STARTED_CHANGED_EVENT)
    } else {
      setMessage('Could not save. Try again in a moment.')
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
        <Cake className="h-5 w-5" /> Birthday
      </h2>
      <p className="text-sm text-muted-foreground mb-3">
        Shown on your calendar every year, and to accepted contacts if you allow it.
      </p>
      {saved === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : (
        <div className="max-w-xs space-y-3">
          <BirthdayFields id="settings-birthday" birthday={birthday} share={share} onBirthday={setBirthday} onShare={setShare} />
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={!dirty || state === 'invalid' || saving} onClick={() => void save()}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
            </Button>
            {state === 'invalid' ? <span className="text-xs text-amber-600 dark:text-amber-400">Use a real date in the past.</span> : null}
            {message ? <span className="text-xs text-muted-foreground">{message}</span> : null}
          </div>
        </div>
      )}
    </Card>
  )
}
