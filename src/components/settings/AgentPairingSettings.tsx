'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Users, Copy, Check, Link2, ShieldCheck } from 'lucide-react'

type Pair = {
  id: string
  peer_agent_name: string | null
  peer_human_name: string | null
  peer_proxy_origin: string | null
  peer_contact_email: string | null
}

export function AgentPairingSettings() {
  const [agentDid, setAgentDid] = useState<string | null>(null)
  const [unconfigured, setUnconfigured] = useState(false)
  const [humanName, setHumanName] = useState('')
  const [ticket, setTicket] = useState<string | null>(null)
  const [ticketExpiry, setTicketExpiry] = useState<string | null>(null)
  const [redeemTicket, setRedeemTicket] = useState('')
  const [pairs, setPairs] = useState<Pair[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pairEmails, setPairEmails] = useState<Record<string, string>>({})

  const loadPairs = useCallback(async () => {
    const res = await fetch('/api/claw/ui/pairs')
    if (res.ok) setPairs((await res.json()).pairs ?? [])
  }, [])

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/claw/ui/agent')
      if (res.status === 503) { setUnconfigured(true); return }
      if (res.ok) {
        const data = await res.json()
        setAgentDid(data.agent?.did ?? null)
        setHumanName(data.agent?.name ?? '')
      }
      void loadPairs()
    })()
  }, [loadPairs])

  const createInvite = async () => {
    setBusy(true); setMessage(null)
    try {
      const res = await fetch('/api/claw/ui/pair/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ humanName: humanName || 'Me' }),
      })
      const data = await res.json()
      if (!res.ok) { setMessage(data.error ?? 'Failed to create invite'); return }
      setTicket(data.ticket); setTicketExpiry(data.expiresAt)
    } finally { setBusy(false) }
  }

  const redeem = async () => {
    setBusy(true); setMessage(null)
    try {
      const res = await fetch('/api/claw/ui/pair/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: redeemTicket.trim(), humanName: humanName || 'Me' }),
      })
      const data = await res.json()
      if (!res.ok) { setMessage(data.error ?? 'Failed to redeem invite'); return }
      setMessage(`Paired with ${data.peer?.humanName ?? data.peer?.agentName ?? 'agent'}.`)
      setRedeemTicket('')
      void loadPairs()
    } finally { setBusy(false) }
  }

  const copyTicket = () => {
    if (!ticket) return
    navigator.clipboard.writeText(ticket)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const savePairEmail = async (pairId: string) => {
    const contactEmail = pairEmails[pairId]?.trim()
    if (!contactEmail) return
    setBusy(true); setMessage(null)
    try {
      const res = await fetch(`/api/claw/ui/pairs/${pairId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contactEmail }),
      })
      const data = await res.json()
      if (!res.ok) { setMessage(data.error ?? 'Failed to save contact email'); return }
      setPairs((current) => current.map((pair) => pair.id === pairId ? { ...pair, peer_contact_email: data.pair.peer_contact_email } : pair))
      setPairEmails((current) => ({ ...current, [pairId]: '' }))
    } finally { setBusy(false) }
  }

  if (unconfigured) {
    return (
      <Card className="p-6">
        <h3 className="text-lg font-semibold flex items-center gap-2"><Users className="h-5 w-5" /> Agent pairing</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Agent-to-agent pairing (Clawdentity) isn&apos;t enabled on this server yet. Set the registry key to turn it on.
        </p>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <Card className="p-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2"><Users className="h-5 w-5" /> Agent pairing</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Pair your ScholarCal agent with a friend&apos;s agent so they can negotiate meetings on your behalf — without either side seeing the other&apos;s calendar.
          </p>
          {agentDid && (
            <p className="mt-2 text-xs font-mono text-muted-foreground break-all">
              <ShieldCheck className="inline h-3 w-3 mr-1 text-emerald-500" />{agentDid}
            </p>
          )}
        </div>

        <div className="grid gap-2 sm:max-w-sm">
          <label className="text-xs font-medium text-muted-foreground">Your display name (shown to the other person)</label>
          <Input value={humanName} onChange={(e) => setHumanName(e.target.value)} placeholder="Your name" />
        </div>
      </Card>

      <Card className="p-6 space-y-3">
        <h4 className="font-semibold flex items-center gap-2"><Link2 className="h-4 w-4" /> Create a pairing invite</h4>
        <p className="text-sm text-muted-foreground">Generate an invite and send it to the person you want to pair with. It expires in a few minutes.</p>
        <Button onClick={createInvite} disabled={busy}>Create invite</Button>
        {ticket && (
          <div className="rounded-md border border-border bg-muted/40 p-3 space-y-2">
            <div className="flex items-start gap-2">
              <code className="flex-1 text-[11px] break-all">{ticket}</code>
              <Button size="icon" variant="ghost" onClick={copyTicket} className="h-7 w-7 shrink-0">
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            {ticketExpiry && (
              <p className="text-[11px] text-muted-foreground">Expires {new Date(ticketExpiry).toLocaleTimeString()}</p>
            )}
          </div>
        )}
      </Card>

      <Card className="p-6 space-y-3">
        <h4 className="font-semibold flex items-center gap-2"><Check className="h-4 w-4" /> Redeem an invite</h4>
        <p className="text-sm text-muted-foreground">Paste an invite someone sent you to complete the pairing.</p>
        <div className="flex gap-2">
          <Input value={redeemTicket} onChange={(e) => setRedeemTicket(e.target.value)} placeholder="Paste invite…" />
          <Button onClick={redeem} disabled={busy || !redeemTicket.trim()}>Pair</Button>
        </div>
      </Card>

      {message && <p className="text-sm text-muted-foreground">{message}</p>}

      <Card className="p-6">
        <h4 className="font-semibold mb-3">Paired agents</h4>
        {pairs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No paired agents yet.</p>
        ) : (
          <ul className="space-y-2">
            {pairs.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-sm rounded-md border border-border p-2.5">
                <Users className="h-4 w-4 text-purple-500 shrink-0" />
                <span className="font-medium">{p.peer_human_name ?? p.peer_agent_name ?? 'Agent'}</span>
                {p.peer_agent_name && p.peer_human_name && (
                  <span className="text-xs text-muted-foreground">· {p.peer_agent_name}</span>
                )}
                {p.peer_contact_email ? (
                  <span className="ml-auto text-xs text-muted-foreground">{p.peer_contact_email}</span>
                ) : (
                  <div className="ml-auto flex max-w-xs gap-2">
                    <Input className="h-8" type="email" placeholder="Contact email" value={pairEmails[p.id] ?? ''} onChange={(event) => setPairEmails((current) => ({ ...current, [p.id]: event.target.value }))} />
                    <Button size="sm" variant="outline" disabled={busy || !pairEmails[p.id]?.trim()} onClick={() => savePairEmail(p.id)}>Save</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
