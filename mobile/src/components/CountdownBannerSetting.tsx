import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Bell } from 'lucide-react'
import { apiJson } from '../lib/api'

/** NTF-017: Settings → Notifications "Countdown banner for upcoming events" (iPhone, stored server-side, default on). */
export function CountdownBannerSetting({ online }: { online: boolean }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const ios = Capacitor.getPlatform() === 'ios'
  useEffect(() => {
    if (!ios) return
    let active = true
    apiJson<{ enabled: boolean }>('/api/notifications/live-activity')
      .then((data) => { if (active) setEnabled(data.enabled !== false) })
      .catch(() => { if (active) setEnabled(true) })
    return () => { active = false }
  }, [ios])
  if (!ios) return null
  async function change(next: boolean) {
    const previous = enabled
    setEnabled(next)
    setSaving(true)
    setNote('')
    try {
      await apiJson('/api/notifications/live-activity', { method: 'PUT', body: JSON.stringify({ enabled: next }) })
    } catch {
      setEnabled(previous)
      setNote('Could not save. Try again.')
    } finally {
      setSaving(false)
    }
  }
  return <article className="setting-row"><Bell /><div className="setting-main"><strong>Countdown banner for upcoming events</strong><small>{note || 'When a reminder fires, show a live countdown on the Lock Screen and Dynamic Island (iOS 17.2 or later).'}</small></div><label className="switch" title="Countdown banner"><input type="checkbox" checked={enabled !== false} disabled={!online || saving || enabled === null} onChange={(event) => void change(event.target.checked)} /><span /></label></article>
}
