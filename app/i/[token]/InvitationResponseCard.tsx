'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Check, Clock3, Loader2, RefreshCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import type { CalendarInvitationStatus } from '@/lib/invitations/calendarInvitations'
import type { InvitationResponse } from '@/lib/invitations/invitationResponseTokens'
import { formatInvitationTime } from '@/lib/invitations/invitationResponsePresentation'

export type PublicInvitation = {
  sender_name: string
  recipient_name: string
  event_title: string
  proposed_start_time: string
  proposed_end_time: string
  all_day: boolean
  timezone: string
  status: CalendarInvitationStatus
}

const ACTIONS: Array<{
  response: InvitationResponse
  label: string
  icon: typeof Check
  variant: 'default' | 'outline' | 'destructive'
}> = [
  { response: 'accept', label: 'Yes, I can make it', icon: Check, variant: 'default' },
  { response: 'reschedule', label: 'I need another time', icon: RefreshCcw, variant: 'outline' },
  { response: 'decline', label: 'No, I can’t make it', icon: X, variant: 'destructive' },
]

function responseForStatus(status: CalendarInvitationStatus): InvitationResponse | null {
  if (status === 'accepted') return 'accept'
  if (status === 'negotiation_pending') return 'reschedule'
  if (status === 'declined') return 'decline'
  return null
}

function statusMessage(status: CalendarInvitationStatus): string | null {
  if (status === 'accepted') return 'You’re going. The event has been added to your ScholarCal calendar.'
  if (status === 'negotiation_pending') return 'You asked for another time. ScholarCal will help coordinate it.'
  if (status === 'declined') return 'You declined this invitation.'
  return null
}

export default function InvitationResponseCard({ token, invitation }: {
  token: string
  invitation: PublicInvitation
}) {
  const [status, setStatus] = useState(invitation.status)
  const [pending, setPending] = useState<InvitationResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [localTime, setLocalTime] = useState('Loading time in your timezone…')

  useEffect(() => {
    setLocalTime(formatInvitationTime(invitation))
  }, [invitation])

  async function respond(response: InvitationResponse) {
    setPending(response)
    setError(null)
    try {
      const result = await fetch('/api/invitations/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, response }),
      })
      const body = await result.json().catch(() => ({}))
      if (!result.ok) throw new Error(body.error || 'Your response could not be saved. Please try again.')
      setStatus(body.status)
    } catch (responseError) {
      setError(responseError instanceof Error
        ? responseError.message
        : 'Your response could not be saved. Please try again.')
    } finally {
      setPending(null)
    }
  }

  const selected = responseForStatus(status)
  const message = statusMessage(status)

  return (
    <Card className="w-full max-w-lg border-border/70 bg-card/90 shadow-2xl backdrop-blur-xl">
      <CardHeader className="space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <CalendarDays className="h-6 w-6 text-primary" aria-hidden="true" />
        </div>
        <div>
          <CardTitle className="text-2xl">{invitation.event_title}</CardTitle>
          <CardDescription className="mt-2 text-base">
            {invitation.sender_name} invited {invitation.recipient_name}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4">
          <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <p className="font-medium">{localTime}</p>
            <p className="mt-1 text-xs text-muted-foreground">Shown in your device’s local timezone</p>
          </div>
        </div>

        {message && (
          <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
            {message} You can change your answer until the event starts.
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <div className="grid gap-2" aria-label="Invitation response options">
          {ACTIONS.map(({ response, label, icon: Icon, variant }) => (
            <Button
              key={response}
              type="button"
              variant={selected === response ? 'default' : variant}
              className="h-11 w-full justify-start gap-3"
              disabled={pending !== null}
              aria-pressed={selected === response}
              onClick={() => respond(response)}
            >
              {pending === response
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <Icon className="h-4 w-4" aria-hidden="true" />}
              {label}
            </Button>
          ))}
        </div>
      </CardContent>
      <CardFooter className="justify-center text-center text-xs text-muted-foreground">
        This secure response link stops working when the event begins.
      </CardFooter>
    </Card>
  )
}
