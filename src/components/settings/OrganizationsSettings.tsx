'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Building2, Check, ChevronDown, ChevronRight, Loader2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import {
  assignableRoles,
  attachableCalendars,
  canEditMember,
  canLeaveOrganization,
  canManageOrganization,
  inviteBody,
  inviteSuggestions,
  inviteValueForContact,
  type InviteContact,
  organizationRoleLabel,
  type UiOrganizationRole,
} from '@/lib/organizations/coreUi'

type OrganizationSummary = {
  id: string
  name: string
  description: string | null
  role: UiOrganizationRole
  pending: boolean
  member_count: number
}

type Member = {
  user_id: string
  name: string | null
  email: string | null
  role: UiOrganizationRole
  pending: boolean
}

type Detail = {
  organization: { id: string; name: string; description: string | null }
  my_user_id: string
  my_role: UiOrganizationRole
  my_pending: boolean
  invitations: { id: string; email: string; role: UiOrganizationRole; last_sent_at: string | null; expires_at: string }[]
  members: Member[]
  calendars: Array<{ id: string; name: string; color: string | null }>
}

type MyCalendar = { id: string; name: string; role?: string | null; organization_id?: string | null }

const selectClass = 'h-8 rounded-md border border-input bg-background px-2 text-xs'

async function call(url: string, method: string, body?: unknown): Promise<any> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Something went wrong')
  return data
}

function fail(error: unknown) {
  toast({ title: 'Organizations', description: error instanceof Error ? error.message : 'Something went wrong', variant: 'destructive' })
}

/** Settings -> Organizations (ORG-011): compact list, invites, members, calendars. */
export function OrganizationsSettings() {
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [newName, setNewName] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await call('/api/organizations', 'GET')
      setOrganizations(data.organizations ?? [])
    } catch (error) {
      fail(error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await action()
      if (done) toast({ title: done })
      await load()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const create = () => {
    const name = newName.trim()
    if (!name) return
    void run(async () => {
      const data = await call('/api/organizations', 'POST', { name })
      setNewName('')
      setOpenId(data.organization?.id ?? null)
    }, 'Organization created')
  }

  const pending = organizations.filter(org => org.pending)
  const joined = organizations.filter(org => !org.pending)

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Building2 className="h-4 w-4" /> Organizations</CardTitle>
        <CardDescription>Groups of ScholarCal users that share calendars. Invite anyone by email. Existing users also get an in-app notice and push.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…</p>
        ) : (
          <>
            {pending.map(org => (
              <div key={org.id} className="flex items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2 text-sm" data-testid="org-invite">
                <span className="truncate">Invitation to <strong>{org.name}</strong> as {organizationRoleLabel(org.role).toLowerCase()}</span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" className="h-7" disabled={busy} onClick={() => run(() => call(`/api/organizations/${org.id}/accept`, 'POST'), `Joined ${org.name}`)}>
                    <Check className="mr-1 h-3.5 w-3.5" />Accept
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => run(() => call(`/api/organizations/${org.id}/decline`, 'POST'), 'Invitation declined')}>
                    Decline
                  </Button>
                </span>
              </div>
            ))}

            {joined.length === 0 && pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">You are not in any organization yet.</p>
            ) : null}

            {joined.map(org => (
              <div key={org.id} className="rounded-md border">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
                  aria-expanded={openId === org.id}
                  onClick={() => setOpenId(openId === org.id ? null : org.id)}
                >
                  {openId === org.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  <span className="flex-1 truncate font-medium">{org.name}</span>
                  <span className="text-xs text-muted-foreground">{organizationRoleLabel(org.role)} · {org.member_count} member{org.member_count === 1 ? '' : 's'}</span>
                </button>
                {openId === org.id ? <OrganizationDetail organizationId={org.id} onChanged={load} onGone={() => { setOpenId(null); void load() }} /> : null}
              </div>
            ))}

            <div className="flex gap-2">
              <Input
                value={newName}
                maxLength={80}
                placeholder="New organization name"
                className="h-8 text-sm"
                onChange={event => setNewName(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') create() }}
              />
              <Button size="sm" className="h-8" disabled={busy || !newName.trim()} onClick={create}>
                <Plus className="mr-1 h-3.5 w-3.5" />Create
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function OrganizationDetail({ organizationId, onChanged, onGone }: { organizationId: string; onChanged: () => void; onGone: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [calendars, setCalendars] = useState<MyCalendar[]>([])
  const [invitee, setInvitee] = useState('')
  const [inviteRole, setInviteRole] = useState<UiOrganizationRole>('member')
  const [attachId, setAttachId] = useState('')
  const [newCalendarName, setNewCalendarName] = useState('')
  const [newCalendarColor, setNewCalendarColor] = useState('#6366f1')
  const [contacts, setContacts] = useState<InviteContact[]>([])
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [activeSuggestion, setActiveSuggestion] = useState(0)
  const inviteBoxRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [data, mine] = await Promise.all([
        call(`/api/organizations/${organizationId}`, 'GET'),
        call('/api/calendars', 'GET').catch(() => ({ calendars: [] })),
      ])
      setDetail(data)
      setCalendars(mine.calendars ?? [])
    } catch (error) {
      fail(error)
    }
  }, [organizationId])

  useEffect(() => { void load() }, [load])

  // Saved contacts for the invite box's suggestions (ORG-011). Best effort.
  useEffect(() => {
    let alive = true
    fetch('/api/contacts?limit=100', { credentials: 'include' })
      .then(res => (res.ok ? res.json() : { contacts: [] }))
      .then(data => { if (alive) setContacts(Array.isArray(data?.contacts) ? data.contacts : []) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (inviteBoxRef.current && !inviteBoxRef.current.contains(event.target as Node)) setSuggestOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  if (!detail) return <p className="px-3 pb-3 text-xs text-muted-foreground">Loading…</p>

  const manage = canManageOrganization(detail.my_role, detail.my_pending)
  const myUserId = detail.my_user_id
  const roles = assignableRoles(detail.my_role)
  const base = `/api/organizations/${organizationId}`
  const attachable = attachableCalendars(calendars)
  const suggestions = inviteSuggestions(contacts, invitee, detail.members.map(member => member.email))
  const showSuggestions = suggestOpen && suggestions.length > 0
  const pickSuggestion = (contact: InviteContact) => {
    setInvitee(inviteValueForContact(contact))
    setSuggestOpen(false)
  }

  const run = async (action: () => Promise<unknown>, done?: string, gone = false) => {
    setBusy(true)
    try {
      await action()
      if (done) toast({ title: done })
      if (gone) onGone()
      else { await load(); onChanged() }
    } catch (error) {
      fail(error)
      await load()
    } finally {
      setBusy(false)
    }
  }

  // ORG-011: a brand-new work calendar created straight into this organization (Ethan, Dec 23).
  const createOrgCalendar = () => {
    const name = newCalendarName.trim()
    if (!name) return
    void run(async () => {
      await call('/api/calendars', 'POST', { name, color: newCalendarColor, calendar_type: 'work', organization_id: organizationId })
      setNewCalendarName('')
    }, 'Calendar created')
  }

  const sendInvite = () => {
    const body = inviteBody(invitee, inviteRole)
    if (!body) return
    void run(async () => {
      const result = await call(`${base}/members`, 'POST', body)
      setInvitee('')
      toast({ title: result.email_sent ? 'Invitation emailed' : 'Invitation updated' })
    })
  }

  return (
    <div className="space-y-3 border-t px-3 py-3 text-sm">
      {detail.organization.description ? <p className="text-xs text-muted-foreground">{detail.organization.description}</p> : null}

      <ul className="space-y-1" aria-label="Members">
        {detail.members.map(member => {
          const isSelf = member.user_id === myUserId
          const editable = canEditMember(detail.my_role, member.role, isSelf)
          return (
            <li key={member.user_id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {member.name || member.email || 'ScholarCal user'}
                {member.email && member.name ? <span className="text-xs text-muted-foreground"> · {member.email}</span> : null}
                {member.pending ? <span className="ml-1 text-xs text-amber-600">invited</span> : null}
              </span>
              {editable && roles.length ? (
                <select
                  aria-label={`Role for ${member.name || member.email || 'member'}`}
                  className={selectClass}
                  value={member.role}
                  disabled={busy}
                  onChange={event => run(() => call(`${base}/members/${member.user_id}`, 'PATCH', { role: event.target.value }), 'Role updated')}
                >
                  {roles.map(role => <option key={role} value={role}>{organizationRoleLabel(role)}</option>)}
                </select>
              ) : (
                <span className="text-xs text-muted-foreground">{organizationRoleLabel(member.role)}</span>
              )}
              {editable ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  aria-label={member.pending ? 'Cancel invitation' : 'Remove member'}
                  disabled={busy}
                  onClick={() => run(() => call(`${base}/members/${member.user_id}`, 'DELETE'), member.pending ? 'Invitation canceled' : 'Member removed')}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>

      {manage && detail.invitations?.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">Pending invitations</h3>
          {detail.invitations.map(invite => (
            <div key={invite.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <div className="min-w-0 flex-1">
                <p className="break-all">{invite.email} · {organizationRoleLabel(invite.role)}</p>
                <p className="text-xs text-muted-foreground">
                  {invite.last_sent_at ? 'Sent ' + new Date(invite.last_sent_at).toLocaleDateString() : 'Not sent'}
                  {' · '}{Date.parse(invite.expires_at) <= Date.now() ? 'Expired' : 'Expires ' + new Date(invite.expires_at).toLocaleDateString()}
                </p>
              </div>
              {canEditMember(detail.my_role, invite.role, false) && <>
                <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => run(() => call(`${base}/invitations`, 'POST', { invitation_id: invite.id, action: 'resend' }), 'Invitation resent')}>Resend</Button>
                <Button size="sm" variant="ghost" disabled={busy}
                  onClick={() => run(() => call(`${base}/invitations`, 'POST', { invitation_id: invite.id, action: 'revoke' }), 'Invitation revoked')}>Revoke</Button>
              </>}
            </div>
          ))}
        </section>
      )}
      {manage ? (
        <div className="flex gap-2">
          <div ref={inviteBoxRef} className="relative flex-1">
            <Input
              value={invitee}
              placeholder="Invite by email or contact name"
              className="h-8 text-sm"
              role="combobox"
              aria-expanded={showSuggestions}
              aria-controls="org-invite-suggestions"
              aria-autocomplete="list"
              autoComplete="off"
              onFocus={() => setSuggestOpen(true)}
              onChange={event => { setInvitee(event.target.value); setSuggestOpen(true); setActiveSuggestion(0) }}
              onKeyDown={event => {
                if (showSuggestions && event.key === 'ArrowDown') { event.preventDefault(); setActiveSuggestion(i => Math.min(i + 1, suggestions.length - 1)); return }
                if (showSuggestions && event.key === 'ArrowUp') { event.preventDefault(); setActiveSuggestion(i => Math.max(i - 1, 0)); return }
                if (event.key === 'Escape') { setSuggestOpen(false); return }
                if (event.key === 'Enter') {
                  if (showSuggestions && suggestions[activeSuggestion]) { event.preventDefault(); pickSuggestion(suggestions[activeSuggestion]); return }
                  sendInvite()
                }
              }}
            />
            {showSuggestions ? (
              <ul
                id="org-invite-suggestions"
                role="listbox"
                aria-label="Contacts"
                className="absolute left-0 right-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-md border bg-popover py-1 text-sm shadow-md"
              >
                {suggestions.map((contact, index) => (
                  <li
                    key={contact.id}
                    role="option"
                    aria-selected={index === activeSuggestion}
                    className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 ${index === activeSuggestion ? 'bg-accent text-accent-foreground' : ''}`}
                    onMouseEnter={() => setActiveSuggestion(index)}
                    onMouseDown={event => { event.preventDefault(); pickSuggestion(contact) }}
                  >
                    <span className="truncate">{contact.name || contact.email}</span>
                    {contact.name && contact.email ? <span className="truncate text-xs text-muted-foreground">{contact.email}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <select aria-label="Invite role" className={selectClass} value={inviteRole} onChange={event => setInviteRole(event.target.value as UiOrganizationRole)}>
            {roles.map(role => <option key={role} value={role}>{organizationRoleLabel(role)}</option>)}
          </select>
          <Button size="sm" className="h-8" disabled={busy || !invitee.trim()} onClick={sendInvite}>Invite</Button>
        </div>
      ) : null}

      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">Calendars (Read-only members can view, everyone else can edit)</p>
        {detail.calendars.length === 0 ? <p className="text-xs text-muted-foreground">No organization calendars yet.</p> : null}
        {detail.calendars.map(calendar => (
          <p key={calendar.id} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: calendar.color ?? '#6366f1' }} />
            {calendar.name}
          </p>
        ))}
        {manage ? (
          <div className="flex gap-2 pt-1">
            <input
              type="color"
              aria-label="New calendar color"
              className="h-8 w-8 shrink-0 cursor-pointer rounded border bg-transparent p-0.5"
              value={newCalendarColor}
              onChange={event => setNewCalendarColor(event.target.value)}
            />
            <Input
              value={newCalendarName}
              placeholder="New organization calendar name"
              className="h-8 flex-1 text-sm"
              maxLength={100}
              onKeyDown={event => { if (event.key === 'Enter' && newCalendarName.trim()) createOrgCalendar() }}
              onChange={event => setNewCalendarName(event.target.value)}
            />
            <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy || !newCalendarName.trim()} onClick={createOrgCalendar}>
              <Plus className="h-3.5 w-3.5" /> New calendar
            </Button>
          </div>
        ) : null}
        {manage && attachable.length ? (
          <div className="flex gap-2 pt-1">
            <select aria-label="Calendar to add" className={`${selectClass} flex-1`} value={attachId} onChange={event => setAttachId(event.target.value)}>
              <option value="">Add one of your shared calendars…</option>
              {attachable.map(calendar => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}
            </select>
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              disabled={busy || !attachId}
              onClick={() => run(async () => { await call(`${base}/calendars`, 'POST', { calendar_id: attachId }); setAttachId('') }, 'Calendar added')}
            >
              Add
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex justify-end gap-2">
        {canLeaveOrganization(detail.my_role, detail.members) ? (
          <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy}
            onClick={() => run(() => call(`${base}/members/${myUserId}`, 'DELETE'), 'You left the organization', true)}>
            Leave
          </Button>
        ) : null}
        {detail.my_role === 'owner' ? (
          <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={busy}
            onClick={() => {
              if (window.confirm(`Delete ${detail.organization.name}? Its calendars stay with their owners.`)) {
                void run(() => call(base, 'DELETE'), 'Organization deleted', true)
              }
            }}>
            Delete organization
          </Button>
        ) : null}
      </div>
    </div>
  )
}
