'use client'

import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { AI_CONSENT_VERSION, AI_DATA_RECIPIENTS } from '@/lib/privacy/aiDisclosure'

/**
 * Settings → General → AI features. The same account-wide choice the iPhone
 * app asks for (SEC-018, IOS-028), so someone who said no there can change it
 * here. An account that was never asked has AI on, as it always has on the web.
 */
export function AiFeaturesCard() {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/settings', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('settings'))))
      .then((body) => { if (!cancelled) setAllowed((body.settings ?? body).ai_data_consent !== 'declined') })
      .catch(() => { if (!cancelled) setMessage('Could not load this setting.') })
    return () => { cancelled = true }
  }, [])

  const change = async (next: boolean) => {
    setSaving(true)
    setMessage(null)
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ ai_data_consent: next ? 'granted' : 'declined', ai_data_consent_version: AI_CONSENT_VERSION }),
    }).catch(() => null)
    setSaving(false)
    if (res?.ok) setAllowed(next)
    else setMessage('Could not save. Try again in a moment.')
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" /> AI features
          </h2>
          <p className="text-sm text-muted-foreground">
            When this is off, your data is not sent to the companies below, on any device. Your calendar, tasks and notes keep working.
          </p>
        </div>
        <Switch
          aria-label="Allow AI features"
          checked={allowed === true}
          disabled={allowed === null || saving}
          onCheckedChange={(next) => void change(next)}
        />
      </div>
      {message ? <p role="alert" className="mt-2 text-sm text-destructive">{message}</p> : null}
      <dl className="mt-4 space-y-2 text-sm">
        {AI_DATA_RECIPIENTS.map((company) => (
          <div key={company.name}>
            <dt className="font-medium">{company.name}</dt>
            <dd className="text-muted-foreground">{company.receives}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
