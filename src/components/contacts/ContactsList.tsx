'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Search, Plus, Pencil, Trash2, Mail, Phone, Building, User, Users, UserPlus, UserCheck, XCircle } from 'lucide-react'
import { isCompleteEmail } from '@/lib/validation/email'

type Contact = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string | null
  organization: string | null
  birthday: string | null
  notes: string | null
  meeting_count: number
  email_count: number
  last_contacted_at: string | null
  created_at: string
}

type ContactFormData = {
  name: string
  email: string
  phone: string
  role: string
  organization: string
  notes: string
  birthday: string
}

type Team = {
  id: string
  name: string
  members: string[]
  createdAt: string
}

type ConnectionRequest = {
  id: string
  direction: 'incoming' | 'outgoing'
  peer: { name: string; email: string }
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
  created_at: string
  responded_at: string | null
}

type ContactConnection = {
  id: string
  peer: { name: string; email: string }
  status: 'active' | 'revoked'
  agent_pairing: 'active' | 'revoked'
  created_at: string
  revoked_at: string | null
}

const emptyForm: ContactFormData = { name: '', email: '', phone: '', role: '', organization: '', notes: '', birthday: '' }

export function ContactsList() {
  const router = useRouter()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ContactFormData>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [lastSavedRegistered, setLastSavedRegistered] = useState<boolean | null>(null)
  const [emailLookupStatus, setEmailLookupStatus] = useState<'idle' | 'checking' | 'found' | 'rate_limited'>('idle')

  const [activeSection, setActiveSection] = useState<'people' | 'requests' | 'teams'>('people')
  const [requests, setRequests] = useState<ConnectionRequest[]>([])
  const [connections, setConnections] = useState<ContactConnection[]>([])
  const [relationshipsLoading, setRelationshipsLoading] = useState(true)
  const [relationshipSavingId, setRelationshipSavingId] = useState<string | null>(null)
  const [teams, setTeams] = useState<Team[]>([])
  const [teamName, setTeamName] = useState('')
  const [selectedMembers, setSelectedMembers] = useState<string[]>([])

  const fetchContacts = useCallback(async () => {
    setLoading(true)
    try {
      const params = search ? `?q=${encodeURIComponent(search)}` : ''
      const res = await fetch(`/api/contacts${params}`)
      if (res.ok) {
        const data = await res.json()
        setContacts(data.contacts)
      }
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [search])

  const fetchRelationships = useCallback(async () => {
    setRelationshipsLoading(true)
    try {
      const [requestsResponse, connectionsResponse] = await Promise.all([
        fetch('/api/contacts/requests?status=pending'),
        fetch('/api/contacts/connections'),
      ])
      if (requestsResponse.ok) {
        const data = await requestsResponse.json()
        setRequests(data.requests ?? [])
      }
      if (connectionsResponse.ok) {
        const data = await connectionsResponse.json()
        setConnections(data.connections ?? [])
      }
    } catch {
      // Keep the address book usable if relationship status is unavailable.
    } finally {
      setRelationshipsLoading(false)
    }
  }, [])

  useEffect(() => {
    const debounce = setTimeout(fetchContacts, 300)
    return () => clearTimeout(debounce)
  }, [fetchContacts])

  useEffect(() => {
    fetchRelationships()
  }, [fetchRelationships])

  // PROTECTED SURFACE — do not change this without doing X.
  // Invariant: only fires once the address is syntactically complete (never
  // on every keystroke) and never renders a distinct "not on ScholarCal"
  // state — a positive confirmation only, so this can't be used to probe
  // arbitrary addresses. Server-side rate limiting lives in the endpoint.
  // Governing requirement(s): CON-006, CON-008 (docs/spec/agents-contacts.md)
  // Regression tests: app/api/contacts/route.test.ts
  useEffect(() => {
    if (!showForm) {
      setEmailLookupStatus('idle')
      return
    }
    const email = form.email.trim()
    if (!isCompleteEmail(email)) {
      setEmailLookupStatus('idle')
      return
    }
    setEmailLookupStatus('checking')
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?lookup_email=${encodeURIComponent(email)}`)
        if (res.status === 429) {
          setEmailLookupStatus('rate_limited')
          return
        }
        if (!res.ok) {
          setEmailLookupStatus('idle')
          return
        }
        const data = await res.json()
        setEmailLookupStatus(data.is_scholarcal_user ? 'found' : 'idle')
      } catch {
        setEmailLookupStatus('idle')
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [form.email, showForm])

  useEffect(() => {
    const raw = window.localStorage.getItem('scholarcal.teams')
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as Team[]
      setTeams(parsed)
    } catch {
      setTeams([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem('scholarcal.teams', JSON.stringify(teams))
  }, [teams])

  const handleSave = async () => {
    if (!form.name.trim()) {
      setError('Name is required')
      return
    }
    setSaving(true)
    setError(null)

    const payload: Record<string, string | null> = {
      name: form.name,
      email: form.email || null,
      phone: form.phone || null,
      role: form.role || null,
      organization: form.organization || null,
      // Their birthday then appears on your calendar every year.
      birthday: form.birthday || null,
      notes: form.notes || null,
    }

    try {
      const url = editingId ? `/api/contacts/${editingId}` : '/api/contacts'
      const method = editingId ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Save failed')
        return
      }

      setShowForm(false)
      setEditingId(null)
      setForm(emptyForm)
      setEmailLookupStatus('idle')
      setLastSavedRegistered(Boolean(data.connection_request_status?.registered || data.connection_request_status?.already_connected))
      setNotice(data.connection_request === 'retry_required'
        ? 'Contact saved, but ScholarCal could not queue the connection request. Saving again will retry.'
        : editingId
          ? (data.connection_request_status?.registered || data.connection_request_status?.already_connected
            ? 'Contact updated. ScholarCal user detected; the private connection request is already in place.'
            : 'Contact updated. If they use ScholarCal, a connection request is pending.')
          : (data.connection_request_status?.registered || data.connection_request_status?.already_connected
            ? 'Contact saved. ScholarCal user detected; a private connection request was sent.'
            : 'Contact saved. If they use ScholarCal, a connection request was sent privately.'))
      fetchContacts()
      fetchRelationships()
    } catch {
      setError('Network error')
    } finally {
      setSaving(false)
    }
  }

  const handleEdit = (c: Contact) => {
    setEditingId(c.id)
    setForm({
      name: c.name,
      email: c.email ?? '',
      phone: c.phone ?? '',
      role: c.role ?? '',
      organization: c.organization ?? '',
      birthday: c.birthday ?? '',
      notes: c.notes ?? '',
    })
    setShowForm(true)
    setError(null)
    setNotice(null)
    setLastSavedRegistered(null)
    setEmailLookupStatus('idle')
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this contact?')) return
    await fetch(`/api/contacts/${id}`, { method: 'DELETE' })
    fetchContacts()
  }

  const handleCancel = () => {
    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
    setError(null)
    setNotice(null)
    setLastSavedRegistered(null)
    setEmailLookupStatus('idle')
  }

  const handleRelationshipAction = async (id: string, action: 'accept' | 'decline' | 'cancel' | 'revoke') => {
    setRelationshipSavingId(id)
    setError(null)
    setNotice(null)
    const url = action === 'revoke'
      ? `/api/contacts/connections/${id}/revoke`
      : action === 'cancel'
        ? `/api/contacts/requests/${id}`
        : `/api/contacts/requests/${id}/${action}`
    try {
      const response = await fetch(url, { method: action === 'cancel' ? 'DELETE' : 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error ?? 'Could not update this connection')
        return
      }
      setNotice(action === 'accept'
        ? 'Contact accepted. Your ScholarCal agents can now negotiate availability.'
        : action === 'revoke'
          ? 'Connection and internal agent pairing revoked.'
          : action === 'decline'
            ? 'Request declined.'
            : 'Request cancelled.')
      await Promise.all([fetchRelationships(), fetchContacts()])
    } catch {
      setError('Network error')
    } finally {
      setRelationshipSavingId(null)
    }
  }

  const toggleMember = (email: string) => {
    setSelectedMembers((prev) => (prev.includes(email) ? prev.filter((m) => m !== email) : [...prev, email]))
  }

  const createTeam = () => {
    if (!teamName.trim() || selectedMembers.length === 0) return
    setTeams((prev) => [
      {
        id: crypto.randomUUID(),
        name: teamName.trim(),
        members: selectedMembers,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ])
    setTeamName('')
    setSelectedMembers([])
  }

  return (
    <div className="max-w-3xl mx-auto p-6">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold">Contacts</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant={activeSection === 'people' ? 'default' : 'outline'} size="sm" onClick={() => setActiveSection('people')}>
            People
          </Button>
          <Button variant={activeSection === 'requests' ? 'default' : 'outline'} size="sm" onClick={() => setActiveSection('requests')}>
            Requests
            {requests.filter((request) => request.direction === 'incoming').length > 0 && (
              <span className="ml-1.5 rounded-full bg-primary-foreground/20 px-1.5 text-[10px]">
                {requests.filter((request) => request.direction === 'incoming').length}
              </span>
            )}
          </Button>
          <Button variant={activeSection === 'teams' ? 'default' : 'outline'} size="sm" onClick={() => setActiveSection('teams')}>
            Teams
          </Button>
        </div>
      </div>

      {notice && (
        <p className="mb-4 rounded-md border border-green-500/30 bg-green-500/10 px-3 py-2 text-sm text-green-700 dark:text-green-300">
          {lastSavedRegistered ? <span className="mr-1 inline-flex items-center align-middle"><UserCheck className="h-3.5 w-3.5" /></span> : null}
          {notice}
        </p>
      )}
      {error && !showForm && <p className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      {activeSection === 'people' && (
        <>
          <div className="flex items-center justify-between mb-4">
            <div className="relative flex-1 mr-3">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search contacts..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <Button
              onClick={() => { setShowForm(true); setEditingId(null); setForm(emptyForm); setError(null); setNotice(null); setEmailLookupStatus('idle') }}
              size="sm"
              data-tour="contacts-add"
            >
              <Plus className="h-4 w-4 mr-1" /> Add Contact
            </Button>
          </div>

          {showForm && (
            <div className="border rounded-lg p-4 mb-4 bg-card">
              <h3 className="font-semibold mb-3">{editingId ? 'Edit Contact' : 'New Contact'}</h3>
              <div className="grid grid-cols-2 gap-3">
                <Input placeholder="Name *" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                <div className="space-y-1">
                  <Input placeholder="Email" type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                  {emailLookupStatus === 'found' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-700 dark:text-green-400">
                      <UserCheck className="h-3 w-3" />
                      On ScholarCal
                    </span>
                  ) : emailLookupStatus === 'checking' ? (
                    <p className="text-xs text-muted-foreground">Checking...</p>
                  ) : emailLookupStatus === 'rate_limited' ? (
                    <p className="text-xs text-muted-foreground">Checking is temporarily limited — try again shortly.</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">If this person uses ScholarCal, saving sends them a private connection request.</p>
                  )}
                </div>
                <Input placeholder="Phone" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                <Input placeholder="Role (e.g. colleague)" value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))} />
                <Input placeholder="Organization" value={form.organization} onChange={e => setForm(f => ({ ...f, organization: e.target.value }))} className="col-span-2" />
                <div className="col-span-2 space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor="contact-birthday">Birthday (optional) — shows on your calendar every year</label>
                  <Input id="contact-birthday" type="date" max={new Date().toISOString().slice(0, 10)} value={form.birthday} onChange={e => setForm(f => ({ ...f, birthday: e.target.value }))} />
                </div>
                <Input placeholder="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} className="col-span-2" />
              </div>
              {error && <p className="text-sm text-destructive mt-2">{error}</p>}
              <div className="flex gap-2 mt-3">
                <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save'}</Button>
                <Button size="sm" variant="ghost" onClick={handleCancel}>Cancel</Button>
              </div>
            </div>
          )}

          {loading ? (
            <p className="text-muted-foreground text-sm">Loading...</p>
          ) : contacts.length === 0 ? (
            <p className="text-muted-foreground text-sm">No contacts found.</p>
          ) : (
            <div className="space-y-2">
              {contacts.map(c => (
                <div key={c.id} className="border rounded-lg p-3 flex items-start justify-between hover:bg-accent/50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="font-medium truncate">{c.name}</span>
                        {c.role && <span className="text-xs bg-secondary px-1.5 py-0.5 rounded">{c.role}</span>}
                        {c.email && (
                          (() => {
                            const email = c.email.toLowerCase()
                            const activeConnection = connections.some((connection) => connection.peer.email.toLowerCase() === email)
                            const pendingRequest = requests.some((request) => request.direction === 'outgoing' && request.status === 'pending' && request.peer.email.toLowerCase() === email)
                            if (!activeConnection && !pendingRequest) return null
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-700 dark:text-green-400">
                                <UserCheck className="h-3 w-3" />
                                {activeConnection ? 'Connected' : 'On ScholarCal'}
                              </span>
                            )
                          })()
                        )}
                      </div>
                    <div className="flex flex-wrap gap-3 mt-1 text-sm text-muted-foreground">
                      {c.email && (
                        <span className="flex items-center gap-1">
                          <Mail className="h-3 w-3" /> {c.email}
                        </span>
                      )}
                      {c.phone && (
                        <span className="flex items-center gap-1">
                          <Phone className="h-3 w-3" /> {c.phone}
                        </span>
                      )}
                      {c.organization && (
                        <span className="flex items-center gap-1">
                          <Building className="h-3 w-3" /> {c.organization}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1 ml-2 shrink-0">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleEdit(c)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDelete(c.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {activeSection === 'requests' && (
        <div className="space-y-6">
          {relationshipsLoading ? (
            <p className="text-sm text-muted-foreground">Loading connection requests…</p>
          ) : (
            <>
              <section className="space-y-2">
                <h2 className="flex items-center gap-2 font-semibold">
                  <UserPlus className="h-4 w-4" /> Incoming requests
                </h2>
                {requests.filter((request) => request.direction === 'incoming').length === 0 ? (
                  <p className="text-sm text-muted-foreground">No incoming requests.</p>
                ) : requests.filter((request) => request.direction === 'incoming').map((request) => (
                  <div key={request.id} className="flex flex-col gap-3 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{request.peer.name}</p>
                      <p className="text-sm text-muted-foreground truncate">{request.peer.email}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Accepting creates a bilateral contact and pairs your ScholarCal agents for scheduling.</p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleRelationshipAction(request.id, 'accept')}
                        disabled={relationshipSavingId === request.id}
                      >
                        <UserCheck className="mr-1 h-3.5 w-3.5" /> Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRelationshipAction(request.id, 'decline')}
                        disabled={relationshipSavingId === request.id}
                      >
                        <XCircle className="mr-1 h-3.5 w-3.5" /> Decline
                      </Button>
                    </div>
                  </div>
                ))}
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold">Outgoing requests</h2>
                {requests.filter((request) => request.direction === 'outgoing').length === 0 ? (
                  <p className="text-sm text-muted-foreground">No pending outgoing requests.</p>
                ) : requests.filter((request) => request.direction === 'outgoing').map((request) => (
                  <div key={request.id} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{request.peer.name}</p>
                      <p className="text-sm text-muted-foreground truncate">{request.peer.email}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-muted-foreground">Pending</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRelationshipAction(request.id, 'cancel')}
                        disabled={relationshipSavingId === request.id}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ))}
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold">Connected people</h2>
                {connections.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No active connections yet.</p>
                ) : connections.map((connection) => (
                  <div key={connection.id} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{connection.peer.name}</p>
                      <p className="text-sm text-muted-foreground truncate">{connection.peer.email}</p>
                      <p className="mt-1 text-xs text-green-600 dark:text-green-400">Agents paired for private scheduling negotiation</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleRelationshipAction(connection.id, 'revoke')}
                      disabled={relationshipSavingId === connection.id}
                    >
                      Revoke
                    </Button>
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      )}

      {activeSection === 'teams' && (
        <div className="space-y-4">
          <div className="border rounded-lg p-4 bg-card space-y-3">
            <h3 className="font-semibold flex items-center gap-2">
              <Users className="h-4 w-4" /> Create Team
            </h3>
            <Input placeholder="Team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} />

            <div>
              <p className="text-sm font-medium mb-2">Select team members</p>
              <div className="max-h-48 overflow-auto border rounded-md p-2 space-y-1">
                {contacts.filter((c) => !!c.email).map((c) => (
                  <label key={c.id} className="flex items-center justify-between text-sm py-1 px-1 hover:bg-accent/50 rounded">
                    <span>{c.name} <span className="text-muted-foreground">({c.email})</span></span>
                    <input
                      type="checkbox"
                      checked={selectedMembers.includes(c.email ?? '')}
                      onChange={() => c.email && toggleMember(c.email)}
                    />
                  </label>
                ))}
                {contacts.filter((c) => !!c.email).length === 0 && (
                  <p className="text-xs text-muted-foreground">Add contacts with emails first.</p>
                )}
              </div>
            </div>

            <Button onClick={createTeam} disabled={!teamName.trim() || selectedMembers.length === 0}>Create Team</Button>
          </div>

          <div className="space-y-2">
            {teams.length === 0 ? (
              <p className="text-sm text-muted-foreground">No teams yet.</p>
            ) : (
              teams.map((team) => (
                <div key={team.id} className="border rounded-lg p-3 bg-card">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{team.name}</p>
                      <p className="text-xs text-muted-foreground">{team.members.length} member(s)</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => router.push('/meetings')}>
                      Open coordination
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2 truncate">{team.members.join(', ')}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
