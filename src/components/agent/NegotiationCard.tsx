'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Calendar, Check, X, ArrowLeftRight } from 'lucide-react'

type ProposedTime = { start: string; end: string }

type NegotiationMessage = {
  id: string
  conversationId: string
  fromDisplayName: string
  messageType: string
  payload: {
    title?: string
    durationMinutes?: number
    proposedTimes?: ProposedTime[]
    alternativeTimes?: ProposedTime[]
    reason?: string
    acceptedTime?: ProposedTime
    message?: string
    urgency?: string
  }
  requiresUserConfirmation: boolean
}

export function NegotiationCard({
  message,
  onDecision,
}: {
  message: NegotiationMessage
  onDecision?: (messageId: string, decision: 'accept' | 'decline' | 'counter') => void
}) {
  const [acting, setActing] = useState(false)
  const [decided, setDecided] = useState<string | null>(null)

  const handleDecision = async (decision: 'accept' | 'decline' | 'counter') => {
    setActing(true)
    try {
      await fetch('/api/agent/negotiate', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: message.id, decision }),
      })
      setDecided(decision)
      onDecision?.(message.id, decision)
    } finally {
      setActing(false)
    }
  }

  const times = message.payload.proposedTimes ?? message.payload.alternativeTimes ?? []
  const title = message.payload.title ?? 'Meeting'
  const isProposal = message.messageType === 'meeting_proposal'
  const isCounter = message.messageType === 'counter_proposal'

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) +
      ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  }

  if (decided) {
    const color = decided === 'accept' ? 'bg-green-50 border-green-200' : decided === 'decline' ? 'bg-red-50 border-red-200' : 'bg-blue-50 border-blue-200'
    return (
      <Card className={color}>
        <CardContent className="py-3 px-4">
          <p className="text-sm">
            {decided === 'accept' ? 'Accepted' : decided === 'decline' ? 'Declined' : 'Counter-proposal sent'}: {title}
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-purple-500" />
            {isProposal ? 'Meeting Proposal' : isCounter ? 'Counter-Proposal' : 'Negotiation'}
          </CardTitle>
          {message.payload.urgency && message.payload.urgency !== 'normal' && (
            <Badge variant={message.payload.urgency === 'high' ? 'destructive' : 'secondary'}>
              {message.payload.urgency}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          From: {message.fromDisplayName}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm font-medium">{title}</p>

        {message.payload.message && (
          <p className="text-sm text-muted-foreground">{message.payload.message}</p>
        )}

        {isCounter && message.payload.reason && (
          <p className="text-sm text-amber-600">{message.payload.reason}</p>
        )}

        {/* Proposed times */}
        {times.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              {isCounter ? 'Alternative times:' : 'Proposed times:'}
            </p>
            {times.slice(0, 5).map((slot, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <Calendar className="h-3 w-3 text-blue-500" />
                <span>{formatTime(slot.start)} - {new Date(slot.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
              </div>
            ))}
          </div>
        )}

        {/* Actions */}
        {message.requiresUserConfirmation && (
          <div className="flex gap-2 pt-1">
            <Button size="sm" onClick={() => handleDecision('accept')} disabled={acting}>
              <Check className="h-3 w-3 mr-1" />
              Accept
            </Button>
            <Button size="sm" variant="outline" onClick={() => handleDecision('counter')} disabled={acting}>
              <ArrowLeftRight className="h-3 w-3 mr-1" />
              Counter
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handleDecision('decline')} disabled={acting}>
              <X className="h-3 w-3 mr-1" />
              Decline
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
