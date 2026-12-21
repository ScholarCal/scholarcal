'use client'

import { useEffect, useState } from 'react'
import { Video } from 'lucide-react'
import { Button } from '@/components/ui/button'

const choices = [
  ['meet', 'Google Meet', 'google', '/api/integrations/google/connect'],
  ['teams', 'Microsoft Teams', 'microsoft', '/api/integrations/microsoft/connect'],
  ['zoom', 'Zoom', 'zoom', '/api/integrations/zoom/oauth/start'],
] as const

type Choice = 'none' | typeof choices[number][0]

export function VideoMeetingPicker({ value, onChange }: {
  value: Choice
  onChange: (choice: Choice) => void
}) {
  const [active, setActive] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    async function refresh() {
      try {
        const response = await fetch('/api/integrations/status', { cache: 'no-store' })
        if (!response.ok) throw new Error()
        const { connections }: { connections: { provider: string; status: string }[] } = await response.json()
        if (live) {
          setActive(connections.filter(c => c.status === 'active').map(c => c.provider))
          setFailed(false)
        }
      } catch { if (live) setFailed(true) }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => { live = false; window.removeEventListener('focus', refresh) }
  }, [])
  return (
    <fieldset className="space-y-2 rounded-lg border p-3">
      <legend className="flex items-center gap-2 px-1 text-sm font-medium">
        <Video className="h-4 w-4" /> Add video meeting
      </legend>
      {failed ? <p role="alert" className="text-xs">Could not check connected accounts.</p>
        : !active ? <p className="text-xs">Checking accounts…</p> : (
          <div className="flex flex-wrap gap-2">
            {choices.map(([choice, label, provider, href]) => active.includes(provider)
              ? <Button key={choice} type="button" size="sm" aria-pressed={value === choice}
                  variant={value === choice ? 'default' : 'outline'}
                  onClick={() => onChange(value === choice ? 'none' : choice)}>{label}</Button>
              : <a key={choice} href={href} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center px-2 py-2 text-xs font-medium text-primary hover:underline">
                  Connect {label}
                </a>)}
          </div>
        )}
    </fieldset>
  )
}
