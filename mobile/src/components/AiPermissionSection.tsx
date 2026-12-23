import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { AI_CONSENT_VERSION, type AiDataConsent } from '../../../lib/privacy/aiDisclosure'
import { apiJson, patchJson } from '../lib/api'
import { readAiConsent, setAiConsent, type AiConsentSettings } from '../lib/aiPermission'
import { AiRecipients } from './AiRecipients'

/** Settings → AI features: change the answer given on the permission screen (IOS-028). */
export function AiPermissionSection({ userId, online }: { userId: string; online: boolean }) {
  const [consent, setConsent] = useState<AiDataConsent | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!online) return
    let active = true
    apiJson<{ settings?: AiConsentSettings }>('/api/settings')
      .then((result) => { if (active) { setConsent(readAiConsent(result.settings)); setLoaded(true) } })
      .catch(() => { if (active) setNote('Could not load this setting.') })
    return () => { active = false }
  }, [online])

  const change = async (next: AiDataConsent) => {
    setSaving(true)
    setNote('')
    try {
      await patchJson('/api/settings', { ai_data_consent: next, ai_data_consent_version: AI_CONSENT_VERSION })
      setConsent(next)
      setAiConsent(userId, next)
    } catch {
      setNote('Could not save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return <section className="settings-section"><h2>AI features</h2>
    <article className="setting-row"><ShieldCheck /><div className="setting-main"><strong>Allow AI features</strong><small>{note || 'When this is off, your data is not sent to the companies below, on any device.'}</small></div><label className="switch" title="Allow AI features"><input type="checkbox" checked={consent === 'granted'} disabled={!online || !loaded || saving} onChange={(event) => void change(event.target.checked ? 'granted' : 'declined')} /><span /></label></article>
    <AiRecipients />
  </section>
}
