'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Sun, Calendar, Mail, AlertTriangle, Clock, ChevronDown, ChevronUp } from 'lucide-react'

type Briefing = {
  date: string
  greeting: string
  scheduleOverview: {
    eventCount: number
    totalMeetingHours: number
    firstEvent: { title: string; time: string } | null
    lastEvent: { title: string; time: string } | null
  }
  freeBlocks: { start: string; end: string; durationMinutes: number }[]
  emailDigest: {
    unreadCount: number
    actionRequiredCount: number
    highPrioritySubjects: string[]
  }
  issues: { type: string; severity: string; title: string; description: string }[]
  suggestions: { type: string; title: string; description: string }[]
}

export function MorningBriefingCard() {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    fetch('/api/briefing')
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setBriefing(data) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <Card className="animate-pulse">
        <CardHeader><CardTitle className="h-6 bg-muted rounded w-48" /></CardHeader>
        <CardContent><div className="h-20 bg-muted rounded" /></CardContent>
      </Card>
    )
  }

  if (!briefing) return null

  const { scheduleOverview, emailDigest, issues, freeBlocks } = briefing

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Sun className="h-5 w-5 text-yellow-500" />
          Morning Briefing
        </CardTitle>
        <p className="text-sm text-muted-foreground">{briefing.greeting}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Schedule summary */}
        <div className="flex items-center gap-4 text-sm">
          <div className="flex items-center gap-1">
            <Calendar className="h-4 w-4 text-blue-500" />
            <span>{scheduleOverview.eventCount} events</span>
          </div>
          <div className="flex items-center gap-1">
            <Clock className="h-4 w-4 text-purple-500" />
            <span>{scheduleOverview.totalMeetingHours}h meetings</span>
          </div>
          {emailDigest.unreadCount > 0 && (
            <div className="flex items-center gap-1">
              <Mail className="h-4 w-4 text-green-500" />
              <span>{emailDigest.unreadCount} unread</span>
            </div>
          )}
        </div>

        {/* Issues */}
        {issues.length > 0 && (
          <div className="space-y-1">
            {issues.slice(0, expanded ? issues.length : 2).map((issue, i) => (
              <div key={i} className="flex items-start gap-2 text-sm">
                <AlertTriangle className={`h-4 w-4 mt-0.5 ${
                  issue.severity === 'critical' ? 'text-red-500' :
                  issue.severity === 'warning' ? 'text-amber-500' : 'text-blue-400'
                }`} />
                <span>{issue.description}</span>
              </div>
            ))}
          </div>
        )}

        {/* First event */}
        {scheduleOverview.firstEvent && (
          <p className="text-sm text-muted-foreground">
            First up: <strong>{scheduleOverview.firstEvent.title}</strong> at {scheduleOverview.firstEvent.time}
          </p>
        )}

        {/* Free blocks */}
        {expanded && freeBlocks.length > 0 && (
          <div className="text-sm">
            <p className="font-medium mb-1">Free blocks:</p>
            {freeBlocks.map((block, i) => (
              <p key={i} className="text-muted-foreground">
                {new Date(block.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} - {' '}
                {new Date(block.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} ({block.durationMinutes}min)
              </p>
            ))}
          </div>
        )}

        {/* High priority emails */}
        {expanded && emailDigest.highPrioritySubjects.length > 0 && (
          <div className="text-sm">
            <p className="font-medium mb-1">Priority emails:</p>
            {emailDigest.highPrioritySubjects.map((subject, i) => (
              <p key={i} className="text-muted-foreground truncate">{subject}</p>
            ))}
          </div>
        )}

        {(issues.length > 2 || freeBlocks.length > 0 || emailDigest.highPrioritySubjects.length > 0) && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronUp className="h-4 w-4 mr-1" /> : <ChevronDown className="h-4 w-4 mr-1" />}
            {expanded ? 'Less' : 'More details'}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
