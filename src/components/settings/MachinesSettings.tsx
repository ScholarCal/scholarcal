'use client'

import { AgentJobs } from '../agents/AgentJobs'
import { useCallback, useEffect, useState } from 'react'
import { Laptop, Loader2, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'

type Machine = {
  id: string
  name: string
  platform: 'macos' | 'windows' | 'linux'
  online: boolean
  last_seen_at: string | null
  runtimes: string[]
  added_at: string
}

const PLATFORM: Record<Machine['platform'], string> = { macos: 'Mac', windows: 'Windows', linux: 'Linux' }
const RUNTIME: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', openrouter: 'OpenRouter' }

export function runtimeLabel(runtime: string): string {
  return RUNTIME[runtime] ?? (runtime.startsWith('ollama:') ? `Ollama (${runtime.slice(7)})` : runtime)
}

/**
 * DEV-023: Settings, Agents, Your machines. Each computer running the
 * ScholarCal companion, whether it is online, what it can run, and a name
 * you choose. Removing one cuts off every chat on it at once.
 */
export function MachinesSettings() {
  const [machines, setMachines] = useState<Machine[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/devices', { credentials: 'include' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not load your machines')
      setMachines(Array.isArray(body.devices) ? body.devices : [])
    } catch (error) {
      toast({ title: 'Your machines are unavailable', description: error instanceof Error ? error.message : undefined, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const rename = async (id: string) => {
    setBusy(id)
    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(id)}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: draft }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not rename this machine')
      setMachines((list) => list.map((m) => (m.id === id ? { ...m, name: body.device.name } : m)))
      setEditing(null)
    } catch (error) {
      toast({ title: 'Not renamed', description: error instanceof Error ? error.message : undefined, variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  const remove = async (id: string) => {
    setBusy(id)
    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'include' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not remove this machine')
      setMachines((list) => list.filter((m) => m.id !== id))
    } catch (error) {
      toast({ title: 'Not removed', description: error instanceof Error ? error.message : undefined, variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-start gap-3">
        <Laptop className="mt-0.5 h-5 w-5 text-primary" />
        <div>
          <h2 className="text-lg font-semibold">Your machines</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Computers where you opened ScholarCal and chose Add this computer. Every chat on them can use ScholarCal with no key to set up.
          </p>
        </div>
      </div>
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : machines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No machines yet. Open the ScholarCal app on a computer, sign in, and choose Add this computer when the robot asks.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {machines.map((machine) => (
            <li key={machine.id} className="flex flex-wrap items-center gap-3 p-3">
              <span
                aria-label={machine.online ? 'Online' : 'Offline'}
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${machine.online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`}
              />
              <div className="min-w-0 flex-1">
                {editing === machine.id ? (
                  <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void rename(machine.id) }}>
                    <Input value={draft} maxLength={40} autoFocus onChange={(event) => setDraft(event.target.value)} aria-label="Machine name" />
                    <Button type="submit" size="sm" disabled={busy === machine.id || !draft.trim()}>Save</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (
                  <>
                    <p className="truncate font-medium">{machine.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {PLATFORM[machine.platform]} · {machine.online ? 'Online now' : machine.last_seen_at ? `Last seen ${new Date(machine.last_seen_at).toLocaleString()}` : 'Not seen yet'}
                      {machine.runtimes.length ? ` · Runs ${machine.runtimes.map(runtimeLabel).join(', ')}` : ''}
                    </p>
                  </>
                )}
              </div>
              {editing !== machine.id && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" aria-label={`Rename ${machine.name}`} onClick={() => { setEditing(machine.id); setDraft(machine.name) }}>
                    <Pencil className="h-4 w-4" /> Rename
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${machine.name}`} disabled={busy === machine.id} onClick={() => void remove(machine.id)}>
                    <Trash2 className="h-4 w-4" /> Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <AgentJobs />
    </Card>
  )
}
