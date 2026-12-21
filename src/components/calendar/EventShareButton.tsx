'use client'

import { useState } from 'react'
import { Share2 } from 'lucide-react'
import { EventSharePanel } from '@/lib/calendar/EventSharePanel'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import type { Event } from '@/types/event'

export function EventShareButton({ event, external = false }: { event: Event; external?: boolean }) {
  const [sharing, setSharing] = useState(false)
  const sharePath = `/api/events/${event.id}/share`
  return (
    <div>
      <Button size="sm" variant="outline" className="gap-2" aria-expanded={sharing}
        onClick={() => setSharing(!sharing)}><Share2 size={14} /> Share</Button>
      {sharing && <EventSharePanel key={event.id} buttonClass="rounded-md bg-primary px-3 py-2 text-primary-foreground"
        create={async includeNotes => {
          const response = await fetch(sharePath, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ includeNotes, external }),
          })
          if (!response.ok) throw new Error(response.status === 403 ? 'Only the owner can share this event.' : 'Could not create a link.')
          return window.location.origin + (await response.json()).path
        }}
        send={async url => {
          const text = `${event.title} · ${new Date(event.start_time).toLocaleString()}`
          if (navigator.share) await navigator.share({ title: event.title, text, url })
          else {
            await navigator.clipboard.writeText(`${text}\n${url}`)
            toast({ title: 'Event link copied' })
          }
        }}
        revoke={async () => {
          if (!(await fetch(sharePath, { method: 'DELETE' })).ok) throw new Error('Could not revoke links.')
        }}
      />}
    </div>
  )
}
