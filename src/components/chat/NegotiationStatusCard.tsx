'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Clock3, RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'

type Candidate = {
  id: string
  start_time: string
  end_time: string
  status: 'proposed' | 'accepted'
}

type NegotiationStatus = {
  status: string
  reschedule?: boolean
  agreed_candidate_id: string | null
}

const TERMINAL = new Set(['agreed', 'finalized', 'canceled', 'failed', 'expired'])

export function NegotiationStatusCard({ message, negotiationId }: { message: string; negotiationId?: string }) {
  const [negotiation, setNegotiation] = useState<NegotiationStatus | null>(null)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [selectedCandidate, setSelectedCandidate] = useState('')
  const [acting, setActing] = useState(false)

  const loadStatus = useCallback(async () => {
    if (!negotiationId) return
    const response = await fetch(`/api/agent-bookings/negotiations/${negotiationId}/status`, { credentials: 'include' })
    if (!response.ok) return
    const body = await response.json()
    setNegotiation(body.negotiation)
    setCandidates(body.candidates ?? [])
    const firstProposed = (body.candidates ?? []).find((candidate: Candidate) => candidate.status === 'proposed')
    if (firstProposed) setSelectedCandidate((current) => body.candidates.some((c: Candidate) => c.status === 'proposed' && c.id === current) ? current : firstProposed.id)
  }, [negotiationId])

  useEffect(() => {
    void loadStatus()
    if (!negotiationId) return
    const interval = window.setInterval(() => { void loadStatus() }, 15_000)
    return () => window.clearInterval(interval)
  }, [loadStatus, negotiationId])

  const answerCounter = async (decision: 'accept' | 'decline') => {
    if (!negotiationId || !selectedCandidate) return
    setActing(true)
    try {
      const response = await fetch(`/api/agent-bookings/negotiations/${negotiationId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ decision, candidateId: selectedCandidate }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not answer the proposed time.')
      await loadStatus()
      toast({ title: decision === 'accept' ? 'Meeting confirmed' : 'Original time kept' })
    } catch (error) {
      toast({ title: 'Could not answer', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' })
    } finally {
      setActing(false)
    }
  }

  const status = negotiation?.status ?? 'proposed'
  const agreed = status === 'agreed' || status === 'finalized'
  const ended = ['canceled', 'failed', 'expired'].includes(status)
  const countered = status === 'countered'
  const proposedCandidates = candidates.filter((candidate) => candidate.status === 'proposed')

  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${
      agreed
        ? 'border-green-100 bg-green-50 text-green-900 dark:border-green-900/50 dark:bg-green-950 dark:text-green-200'
        : ended
          ? 'border-red-100 bg-red-50 text-red-900 dark:border-red-900/50 dark:bg-red-950 dark:text-red-200'
          : 'border-blue-100 bg-blue-50 text-blue-900 dark:border-blue-900/50 dark:bg-blue-950 dark:text-blue-200'
    }`}>
      <div className="flex items-start gap-2">
        {agreed ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : ended ? <X className="mt-0.5 h-4 w-4 shrink-0" /> : <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p>{agreed ? 'Meeting confirmed and added to both calendars.' : ended ? `Meeting proposal ${status}.` : countered ? 'A different time was proposed.' : message}</p>
          {!TERMINAL.has(status) && !countered && (
            <p className="mt-1 text-xs opacity-75">Awaiting their response. This status refreshes automatically.</p>
          )}
        </div>
        {!TERMINAL.has(status) && (
          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => void loadStatus()} title="Refresh proposal status">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      {countered && proposedCandidates.length > 0 && (
        <div className="mt-2 space-y-2 border-t border-current/10 pt-2">
          <select
            className="h-8 w-full rounded-md border border-current/20 bg-background px-2 text-xs text-foreground"
            value={selectedCandidate || proposedCandidates[0].id}
            onChange={(event) => setSelectedCandidate(event.target.value)}
          >
            {proposedCandidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {new Date(candidate.start_time).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </option>
            ))}
          </select>
          <Button size="sm" className="h-8 w-full text-xs" disabled={acting} onClick={() => answerCounter('accept')}>
            {acting ? 'Accepting…' : 'Accept proposed time'}
          </Button>
          {negotiation?.reschedule && <Button size="sm" variant="outline" disabled={acting} onClick={() => answerCounter('decline')}>
            Decline and keep original time
          </Button>}
        </div>
      )}
    </div>
  )
}
