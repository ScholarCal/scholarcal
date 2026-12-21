'use client'

import React, { useState } from 'react'
import { Bot, Coins, KeyRound, Pencil, Smartphone, X } from 'lucide-react'
import type { CreditOperationKind, CreditTariffUnit } from '@/lib/credits/tariffs'
import { credits, useCredits, type KeyUsage } from './Credits'

const actions: Record<CreditOperationKind, string> = {
  ai_scheduling: 'Ask ScholarCal',
  meeting_transcription: 'Transcription',
  youtube_summary: 'YouTube summary',
  connected_agent_change: 'Agent event change',
}

const units: Record<CreditTariffUnit, string> = {
  request: 'request',
  started_audio_minute: 'started minute',
  video_up_to_30_min: 'video',
  change: 'change',
}
const card = 'rounded-xl border bg-card text-card-foreground shadow-sm'
const caption = 'text-xs text-muted-foreground'
const number = (n: number) => n.toLocaleString()

function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const percent = max > 0 ? Math.min(100, 100 * value / max) : 0
  return (
    <div role="meter" aria-label={label} aria-valuenow={Math.round(percent)}
      aria-valuetext={`${value} of ${max}`} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-indigo-500" style={{ width: percent + '%' }} />
    </div>
  )
}

function AgentCap({ agent }: { agent: KeyUsage }) {
  const { refresh } = useCredits()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const name = agent.label || agent.prefix
  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(false)
    try {
      const res = await fetch('/api/credits', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyId: agent.id, cap: Number(draft) }),
      })
      if (!res.ok) throw new Error()
      setDraft(null)
      refresh()
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">{name}</span>
          <span className={caption}>{agent.active ? agent.prefix : 'Inactive'}</span>
        </span>
        {agent.cap === null ? <span className={caption}>Spending disabled</span> : (
          <span className="flex items-center gap-3 tabular-nums">
            {number(agent.spent + agent.held)} / {credits(agent.cap)}
            {agent.active && draft === null && (
              <button className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                aria-label={`Edit cap for ${name}`} onClick={() => { setDraft(String(agent.cap)); setError(false) }}>
                <Pencil className="h-3 w-3" /> Edit cap
              </button>
            )}
          </span>
        )}
      </div>
      {agent.cap !== null && <Meter value={agent.spent + agent.held} max={agent.cap} label={`${name} monthly usage`} />}
      {(agent.held > 0 || agent.spent > 0) && (
        <p className={caption}>{number(agent.spent)} spent · {number(agent.held)} on hold</p>
      )}
      {draft !== null && agent.active && agent.cap !== null && (
        <form onSubmit={save} className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs">
            Monthly cap
            <input type="number" required min={0} max={2147483647} step={1} value={draft}
              className="w-28 rounded-md border bg-background p-2 text-sm" disabled={saving}
              onChange={e => setDraft(e.target.value)} />
          </label>
          <button disabled={saving} className="rounded-md bg-primary px-3 py-2 text-xs text-primary-foreground">
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" disabled={saving} aria-label="Cancel edit" className="p-2" onClick={() => setDraft(null)}>
            <X className="h-4 w-4" />
          </button>
          {error && <p role="alert" className="text-xs text-destructive">Couldn’t save this cap. Try again.</p>}
        </form>
      )}
    </li>
  )
}

export function CreditsPanel() {
  const { data } = useCredits()
  const [filter, setFilter] = useState('all')
  if (!data) return null
  const held = data.holds.reduce((sum, hold) => sum + hold.quoted_max_credits, 0)
  const recent = data.activity.filter(item => filter === 'all' || item.origin === filter)
  return (
    <div className="space-y-4 pb-16 text-sm lg:pb-0">
      <div className="grid gap-4 sm:grid-cols-2">
        <section className={card + ' flex flex-col justify-between gap-4 p-5'}>
          <h2 className="flex items-center gap-2 font-medium"><Coins className="h-4 w-4 text-indigo-500" /> Available credits</h2>
          <div className="space-y-3">
            <p className="text-3xl font-semibold tracking-tight tabular-nums">
              {data.unlimited ? 'Unlimited' : number(data.balance ?? 0)}
            </p>
            {data.unlimited ? <p className={caption}>No monthly grant or reset.</p> : (
              <>
                <Meter label="Monthly credits available" value={data.remaining ?? 0} max={data.grant ?? 0} />
                <div className={caption}>{number(data.remaining ?? 0)} of {credits(data.grant ?? 0)} left this period</div>
              </>
            )}
          </div>
          <div className="flex flex-wrap justify-between gap-1 border-t pt-3 text-xs">
            <span>{number(held)} on hold</span>
            {!data.unlimited && <time dateTime={data.reset}>Resets {new Date(data.reset).toLocaleDateString('en-US',
              { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} UTC</time>}
          </div>
        </section>
        <section className={card + ' px-5 py-4'}>
          <h2 className="mb-2 font-medium">Credit rates</h2>
          <table className="w-full text-left text-xs" aria-label="Credit rates">
            <tbody className="divide-y">
              {(Object.keys(data.rates) as CreditOperationKind[]).map(kind => {
                const rate = data.rates[kind]
                return rate == null ? null : (
                  <tr key={kind}>
                    <th className="py-2 font-normal">{actions[kind]}<span className="block text-muted-foreground">Per {units[rate.unit]}</span></th>
                    <td className="text-right font-medium tabular-nums">{credits(rate.price)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      </div>
      <section className={card + ' px-5 pt-4 pb-1'}>
        <h2 className="font-medium">Agent spending limits</h2>
        <p className={caption + ' mb-3 mt-1'}>Caps reset on the first of each month at 00:00 UTC. Holds count toward the cap.
          {data.unlimited && ' Agent limits use the listed rates even with unlimited credits.'}</p>
        {data.keys.length ? <ul className="divide-y border-t">
          {data.keys.map(agent => <AgentCap key={agent.id} agent={agent} />)}
        </ul> : <p className={caption + ' pb-3'}>No connected API keys.</p>}
      </section>
      <section className={card + ' px-5'}>
        <div className="flex flex-wrap items-center justify-between gap-2 py-4">
          <h2 className="font-medium">Recent activity</h2>
          <div className="flex rounded-lg bg-muted p-1 text-xs" role="group" aria-label="Activity source">
            {Object.entries({ all: 'All', app: 'App', connected_agent: 'Agents' }).map(([id, label]) => (
              <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}
                className="rounded-md px-2.5 py-1 aria-pressed:bg-background aria-pressed:shadow-sm">{label}</button>
            ))}
          </div>
        </div>
        {recent.length ? <ul className="divide-y border-t">
          {recent.map(item => {
            const agent = item.origin === 'connected_agent'
            const Icon = agent ? Bot : Smartphone
            return (
              <li key={item.id} className="flex items-center gap-3 py-3">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{actions[item.kind]}</p>
                  <p className={caption + ' truncate'}>{agent ? `Agent · ${item.label || 'Deleted key'}` : 'App'}</p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-medium tabular-nums">{item.status === 'held' ? 'On hold · ' : item.status === 'released' ? 'Released · ' : ''}{credits(item.credits)}</p>
                  <time dateTime={item.time} className={caption}>{new Date(item.time).toLocaleString(undefined,
                    { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
                </div>
              </li>
            )
          })}
        </ul> : <p className={caption + ' pb-5'}>No recent activity for this source.</p>}
      </section>
    </div>
  )
}
