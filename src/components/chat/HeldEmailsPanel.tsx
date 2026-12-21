'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/button'

type HeldEmail = {
  id: string
  source: string
  provider: 'google' | 'microsoft'
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  error: string | null
  created_at: string
}

const SOURCE_LABELS: Record<string, string> = {
  ask_scholarcal: 'Ask ScholarCal',
  workflow_auto_step: 'a workflow step',
  automation: 'an automation',
  agent_negotiation: 'a meeting negotiation',
  a2a_fallback: 'a meeting negotiation',
  public_api_agent: 'an agent using your API key',
}

/**
 * Emails an AI step wrote, waiting for the owner's Send (SEC-013). Each card
 * shows the whole message and every recipient; nothing goes out until Send.
 */
export function HeldEmailsPanel({ refreshMs = 60_000 }: { refreshMs?: number }) {
  const [emails, setEmails] = useState<HeldEmail[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/mail/held', { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json() as { emails?: HeldEmail[] }
      setEmails(data.emails ?? [])
    } catch {
      // Keep the last list; the next refresh tries again.
    }
  }, [])

  useEffect(() => {
    void load()
    const onFocus = () => { if (document.visibilityState === 'visible') void load() }
    const timer = window.setInterval(onFocus, refreshMs)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [load, refreshMs])

  const act = async (email: HeldEmail, action: 'send' | 'discard') => {
    setBusy(email.id)
    setNotice('')
    try {
      const response = await fetch(`/api/mail/held/${email.id}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await response.json().catch(() => ({})) as { message?: string; error?: string }
      if (response.ok) setNotice(action === 'send' ? `Sent to ${email.to.join(', ')}.` : 'Discarded. Nothing was sent.')
      else setNotice(data.message ?? data.error ?? 'That did not work. Try again.')
    } finally {
      setBusy(null)
      await load()
    }
  }

  if (emails.length === 0 && !notice) return null
  return (
    <section aria-label="Emails waiting for your Send" className="space-y-2">
      {emails.map((email) => (
        <article key={email.id} className="rounded-lg border bg-card p-3 text-sm space-y-2">
          <p className="text-xs text-muted-foreground">
            Written by {SOURCE_LABELS[email.source] ?? 'ScholarCal'}. Nothing goes out until you press Send.
          </p>
          <dl className="grid grid-cols-[auto,1fr] gap-x-2 gap-y-0.5 text-xs">
            <dt className="text-muted-foreground">To</dt><dd className="break-all">{email.to.join(', ')}</dd>
            {email.cc.length > 0 && <><dt className="text-muted-foreground">Cc</dt><dd className="break-all">{email.cc.join(', ')}</dd></>}
            {email.bcc.length > 0 && <><dt className="text-muted-foreground">Bcc</dt><dd className="break-all">{email.bcc.join(', ')}</dd></>}
            <dt className="text-muted-foreground">Subject</dt><dd>{email.subject}</dd>
          </dl>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-xs font-sans">{email.body}</pre>
          {email.error && <p className="text-xs text-red-500">Last try: {email.error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" className="h-7 text-xs" disabled={busy !== null} onClick={() => void act(email, 'send')}>
              Send
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={busy !== null} onClick={() => void act(email, 'discard')}>
              Discard
            </Button>
          </div>
        </article>
      ))}
      {notice && <p className="text-xs text-muted-foreground" role="status">{notice}</p>}
    </section>
  )
}
