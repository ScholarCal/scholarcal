'use client'

import { useEffect, useMemo, useState } from 'react'
import { CalendarPlus, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'

type Connection = { id: string; peer: { name: string; email: string } }
type Contact = { id: string; name: string; email: string | null }

function localInput(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

export function ScheduleMeetingPortal() {
  const defaults = useMemo(() => {
    const start = new Date(Date.now() + 60 * 60_000); start.setMinutes(0, 0, 0)
    return { start: localInput(start), end: localInput(new Date(start.getTime() + 30 * 60_000)) }
  }, [])
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [provider, setProvider] = useState<'google' | 'microsoft'>('google')
  const [start, setStart] = useState(defaults.start)
  const [end, setEnd] = useState(defaults.end)
  const [emails, setEmails] = useState('')
  const [connections, setConnections] = useState<Connection[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [selectedContacts, setSelectedContacts] = useState<string[]>([])
  const [working, setWorking] = useState(false)

  useEffect(() => {
    if (!open) return
    Promise.all([
      fetch('/api/contacts/connections').then((res) => res.ok ? res.json() : { connections: [] }),
      fetch('/api/contacts?limit=100').then((res) => res.ok ? res.json() : { contacts: [] }),
    ]).then(([connectionBody, contactBody]) => {
      setConnections(connectionBody.connections ?? [])
      setContacts((contactBody.contacts ?? []).filter((contact: Contact) => Boolean(contact.email)))
    }).catch(() => { setConnections([]); setContacts([]) })
  }, [open])

  async function schedule() {
    setWorking(true)
    try {
      const selectedConnections = connections.filter((connection) => selected.includes(connection.id))
      const recipients = Array.from(new Set([
        ...emails.split(/[;,\n]+/).map((email) => email.trim().toLowerCase()).filter(Boolean),
        ...selectedConnections.map((connection) => connection.peer.email.toLowerCase()),
        ...contacts.filter((contact) => selectedContacts.includes(contact.id) && contact.email).map((contact) => contact.email!.toLowerCase()),
      ]))
      const response = await fetch('/api/meetings/schedule', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title, provider,
          start_time: new Date(start).toISOString(), end_time: new Date(end).toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          recipients, connection_ids: selected, idempotency_key: crypto.randomUUID(),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Could not schedule meeting.')
      toast({ title: 'Meeting scheduled', description: `${provider === 'google' ? 'Google Meet' : 'Teams'} invitations were created.` })
      setOpen(false); setTitle(''); setEmails(''); setSelected([]); setSelectedContacts([])
    } catch (error) {
      toast({ title: 'Scheduling failed', description: error instanceof Error ? error.message : 'Unknown error', variant: 'destructive' })
    } finally { setWorking(false) }
  }

  if (!open) return <Button onClick={() => setOpen(true)}><CalendarPlus className="mr-2 h-4 w-4" />Schedule meeting</Button>
  return (
    <div className="rounded-lg border bg-card p-4 space-y-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Schedule a meeting</h3><Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button></div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1 md:col-span-2"><span className="text-sm font-medium">Title</span><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Project check-in" /></label>
        <label className="space-y-1">
          <span className="text-sm font-medium">Provider</span>
          <select
            className="flex h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={provider}
            onChange={(e) => setProvider(e.target.value as typeof provider)}
          >
            <option value="google">Google Meet</option>
            <option value="microsoft">Microsoft Teams</option>
            <option disabled>Zoom (in progress)</option>
          </select>
        </label>
        <label className="space-y-1"><span className="text-sm font-medium">Recipients</span><Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="name@example.com, another@example.com" /></label>
        <label className="space-y-1"><span className="text-sm font-medium">Starts</span><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="space-y-1"><span className="text-sm font-medium">Ends</span><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      {connections.length > 0 && <div className="space-y-2"><p className="text-sm font-medium">ScholarCal contacts</p><div className="flex flex-wrap gap-2">{connections.map((connection) => <label key={connection.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><input type="checkbox" checked={selected.includes(connection.id)} onChange={(e) => setSelected((current) => e.target.checked ? [...current, connection.id] : current.filter((id) => id !== connection.id))} />{connection.peer.name} <span className="text-muted-foreground">{connection.peer.email}</span></label>)}</div></div>}
      {contacts.length > 0 && <div className="space-y-2"><p className="text-sm font-medium">Saved contacts</p><div className="flex flex-wrap gap-2">{contacts.map((contact) => <label key={contact.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><input type="checkbox" checked={selectedContacts.includes(contact.id)} onChange={(e) => setSelectedContacts((current) => e.target.checked ? [...current, contact.id] : current.filter((id) => id !== contact.id))} />{contact.name} <span className="text-muted-foreground">{contact.email}</span></label>)}</div></div>}
      <Button onClick={() => void schedule()} disabled={working || !title.trim() || !start || !end}>{working && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create link and send invitations</Button>
    </div>
  )
}
