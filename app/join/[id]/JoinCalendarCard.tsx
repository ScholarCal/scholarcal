'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { Calendar, Loader2, CheckCircle2 } from 'lucide-react'
import type { PublicSharedCalendarInvitation } from '@/lib/sharedCalendars/publicInvitation'

function signInPath(token: string): string {
  return `/auth/signin?returnTo=${encodeURIComponent(`/join/${token}`)}`
}

export default function JoinCalendarCard({
  invitationToken,
  initialInfo,
}: {
  invitationToken: string
  initialInfo: PublicSharedCalendarInvitation
}) {
  const router = useRouter()
  const [joining, setJoining] = useState(false)
  const [joined, setJoined] = useState(false)
  const [calendarInfo, setCalendarInfo] = useState(initialInfo)

  // Authenticated users receive the authoritative role/email-bound check and
  // idempotent acceptance state. Anonymous visitors can still see the landing
  // page and its rich link preview before signing in.
  useEffect(() => {
    fetch(`/api/calendars/${encodeURIComponent(invitationToken)}/info`, { credentials: 'include' })
      .then(async (response) => {
        if (response.status === 401) return
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error ?? 'This invitation is not available for this account.')
        setCalendarInfo({
          calendarId: body.id,
          calendarName: body.name,
          calendarColor: body.color,
          ownerName: body.owner_name,
          role: body.role,
        })
        setJoined(Boolean(body.accepted))
      })
      .catch(() => undefined)
  }, [invitationToken])

  const handleJoin = async () => {
    setJoining(true)
    try {
      const response = await fetch(`/api/calendars/${encodeURIComponent(invitationToken)}/join`, {
        method: 'POST',
        credentials: 'include',
      })
      if (response.status === 401) {
        router.push(signInPath(invitationToken))
        return
      }
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Failed to join')
      toast({
        title: 'Joined!',
        description: `Successfully joined “${calendarInfo.calendarName}” as a ${calendarInfo.role}.`,
      })
      setJoined(true)
      window.setTimeout(() => router.push('/dashboard'), 1500)
    } catch (error) {
      toast({
        title: 'Could not join calendar',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      setJoining(false)
    }
  }

  const handleDecline = async () => {
    setJoining(true)
    try {
      const response = await fetch(`/api/calendars/${encodeURIComponent(invitationToken)}/decline`, {
        method: 'POST',
        credentials: 'include',
      })
      if (response.status === 401) {
        router.push(signInPath(invitationToken))
        return
      }
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Failed to decline invitation')
      toast({ title: 'Invitation declined' })
      router.push('/dashboard')
    } catch (error) {
      toast({
        title: 'Could not decline invitation',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      setJoining(false)
    }
  }

  return (
    <Card className="relative w-full max-w-[420px] overflow-hidden border-border/80 bg-card/80 shadow-2xl backdrop-blur-xl">
      <div className="absolute inset-x-0 top-0 h-1.5" style={{ backgroundColor: calendarInfo.calendarColor }} />
      <CardHeader className="pt-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <Calendar className="h-6 w-6" style={{ color: calendarInfo.calendarColor }} />
        </div>
        <CardTitle className="text-xl font-bold tracking-tight">
          Join {calendarInfo.ownerName}’s shared calendar
        </CardTitle>
        <CardDescription className="mt-1 text-sm">
          Review the invitation, then sign in to ScholarCal to accept it.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 py-2 text-center">
        <div className="rounded-lg border border-border/50 bg-background/60 p-4">
          <div className="text-lg font-semibold tracking-tight text-foreground">
            {calendarInfo.calendarName}
          </div>
          <div className="mt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Role: {calendarInfo.role}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {calendarInfo.role === 'editor'
              ? 'Editors can view, add, and edit events.'
              : 'Viewers can see events but cannot change them.'}
          </p>
        </div>
      </CardContent>

      <CardFooter className="flex flex-col gap-2 pb-8 pt-4">
        {joined ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-600">
            <CheckCircle2 className="h-5 w-5 animate-bounce" />
            Redirecting you to the calendar…
          </div>
        ) : (
          <>
            <Button
              onClick={handleJoin}
              disabled={joining}
              className="w-full gap-2 font-semibold shadow-lg"
              style={{ backgroundColor: calendarInfo.calendarColor }}
            >
              {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Accept & Join Calendar'}
            </Button>
            <Button
              variant="ghost"
              onClick={handleDecline}
              disabled={joining}
              className="w-full text-xs text-muted-foreground hover:text-foreground"
            >
              Decline Invitation
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  )
}
