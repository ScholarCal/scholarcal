import { useState } from 'react'
import { Browser } from '@capacitor/browser'
import { Loader2, ShieldCheck } from 'lucide-react'
import { AI_CONSENT_VERSION, type AiDataConsent } from '../../../lib/privacy/aiDisclosure'
import { AiRecipients } from '../components/AiRecipients'
import { API_ORIGIN, patchJson } from '../lib/api'

/**
 * IOS-028: asked once after sign-in, before anything can reach an AI company.
 * Both answers open the app. Saying no costs only the AI features.
 */
export function AiPermissionScreen({ onAnswer }: { onAnswer: (consent: AiDataConsent) => void }) {
  const [saving, setSaving] = useState<AiDataConsent | null>(null)
  const [error, setError] = useState<string | null>(null)

  const answer = async (consent: AiDataConsent) => {
    setSaving(consent)
    setError(null)
    try {
      await patchJson('/api/settings', { ai_data_consent: consent, ai_data_consent_version: AI_CONSENT_VERSION })
      onAnswer(consent)
    } catch {
      // An unsaved no still holds on this phone, and is asked again next launch.
      // An unsaved yes is not a yes.
      if (consent === 'declined') { onAnswer(consent); return }
      setError('Could not save your choice. Check your connection and try again.')
      setSaving(null)
    }
  }

  return <main className="screen-content onboarding-screen ai-permission">
    <div className="onboarding-card">
      <span className="onboarding-icon"><ShieldCheck /></span>
      <h1>Allow AI features?</h1>
      <p className="onboarding-body">The assistant, voice, meeting transcripts and summaries, and smart search send some of your personal data to these companies:</p>
      <AiRecipients />
      <p className="onboarding-body">Your calendar, tasks and notes work without AI. You can change this any time in Settings.</p>
      {error ? <div className="notice error" role="alert">{error}</div> : null}
      <div className="onboarding-actions">
        <button className="button primary full" disabled={saving !== null} onClick={() => void answer('granted')}>
          {saving === 'granted' ? <Loader2 className="spin" /> : null} Allow
        </button>
        <button className="button secondary full" disabled={saving !== null} onClick={() => void answer('declined')}>
          {saving === 'declined' ? <Loader2 className="spin" /> : null} Don’t allow
        </button>
      </div>
    </div>
    <button className="onboarding-exit" onClick={() => void Browser.open({ url: `${API_ORIGIN}/privacy` })}>Read the privacy policy</button>
  </main>
}
