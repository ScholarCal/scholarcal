'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { Loader2, Search, Share2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'

import {
  buildShareRecipients,
  MAX_SHARE_RECIPIENTS,
  parseEmailList,
  summarizeShareResults,
  type ShareContact,
  type ShareResultLike,
} from './noteSharingUi'

type Share = { shared_with_user_id: string; permission: 'view' | 'edit'; name: string; email: string | null }
type Organization = { id: string; name: string }

/**
 * ORG-007 / ORG-011: compact share dialog for a note's author. Pick several
 * saved contacts and/or type emails, choose view or edit, share in one go;
 * see and remove current shares; tag the note with an organization.
 * Nobody is emailed: recipients get an in-app notice and a push.
 */
export function NoteShareDialog({
  noteId,
  open,
  onOpenChange,
  organizationId,
  organizations,
  onOrganizationChange,
}: {
  noteId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  organizationId: string | null
  organizations: Organization[]
  onOrganizationChange: (organizationId: string | null) => void
}) {
  const { toast } = useToast()
  const [contacts, setContacts] = useState<ShareContact[]>([])
  const [shares, setShares] = useState<Share[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const [emailsText, setEmailsText] = useState('')
  const [permission, setPermission] = useState<'view' | 'edit'>('view')
  const [busy, setBusy] = useState(false)
  const [tagging, setTagging] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.all([
      fetch('/api/contacts?limit=100', { credentials: 'include' }).then((r) => r.ok ? r.json() : { contacts: [] }),
      fetch(`/api/notes/${encodeURIComponent(noteId)}/shares`, { credentials: 'include' }).then((r) => r.ok ? r.json() : { shares: [] }),
    ]).then(([contactBody, shareBody]) => {
      if (cancelled) return
      setContacts(((contactBody.contacts ?? []) as ShareContact[]).filter((contact) => contact.name))
      setShares((shareBody.shares ?? []) as Share[])
    }).catch(() => {})
    return () => { cancelled = true }
  }, [open, noteId])

  const visibleContacts = useMemo(() => {
    const query = filter.trim().toLowerCase()
    return contacts.filter((contact) => !query || contact.name.toLowerCase().includes(query) || (contact.email ?? '').toLowerCase().includes(query))
  }, [contacts, filter])

  const typed = parseEmailList(emailsText)
  const recipients = buildShareRecipients(contacts, selected, typed.emails, permission)

  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id])

  const share = async () => {
    if (recipients.length === 0) return
    setBusy(true)
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}/shares`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipients }),
      })
      const body = await response.json().catch(() => ({})) as { results?: ShareResultLike[]; error?: string }
      if (!response.ok || !body.results) throw new Error(body.error ?? 'Could not share this note.')
      const summary = summarizeShareResults(body.results)
      toast({ title: summary.title, description: summary.detail ?? undefined })
      setSelected([])
      setEmailsText('')
      const refreshed = await fetch(`/api/notes/${encodeURIComponent(noteId)}/shares`, { credentials: 'include' }).then((r) => r.json()).catch(() => null)
      if (refreshed?.shares) setShares(refreshed.shares)
    } catch (cause) {
      toast({ title: 'Not shared', description: cause instanceof Error ? cause.message : 'Try again.', variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const unshare = async (userId: string) => {
    const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}/shares?shared_with_user_id=${encodeURIComponent(userId)}`, {
      method: 'DELETE', credentials: 'include',
    })
    if (response.ok) setShares((current) => current.filter((row) => row.shared_with_user_id !== userId))
    else toast({ title: 'Could not remove access', variant: 'destructive' })
  }

  const retag = async (value: string) => {
    const next = value || null
    setTagging(true)
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}/organization`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: next }),
      })
      if (!response.ok) throw new Error('Could not change the organization.')
      onOrganizationChange(next)
    } catch (cause) {
      toast({ title: 'Organization not changed', description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' })
    } finally {
      setTagging(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Share note</DialogTitle>
          <DialogDescription>People get an in-app notice and a push. Nobody is emailed.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={filter} onChange={(event) => setFilter(event.target.value)} className="h-8 pl-8 text-xs" placeholder="Find contacts" aria-label="Find contacts" />
          </div>
          <div className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border p-1" role="group" aria-label="Contacts">
            {visibleContacts.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">No saved contacts match.</p> : null}
            {visibleContacts.map((contact) => (
              <label key={contact.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-muted/60">
                <Checkbox checked={selected.includes(contact.id)} onCheckedChange={() => toggle(contact.id)} aria-label={`Share with ${contact.name}`} />
                <span className="min-w-0 flex-1 truncate">{contact.name}</span>
                {contact.email ? <span className="truncate text-[11px] text-muted-foreground">{contact.email}</span> : null}
              </label>
            ))}
          </div>
          <Input
            value={emailsText}
            onChange={(event) => setEmailsText(event.target.value)}
            className="h-8 text-xs"
            placeholder="Or type emails, separated by commas"
            aria-label="Emails"
          />
          {typed.invalid.length ? <p className="text-[11px] text-destructive">Not an email: {typed.invalid.join(', ')}</p> : null}
          <div className="flex items-center gap-2">
            <select
              value={permission}
              onChange={(event) => setPermission(event.target.value === 'edit' ? 'edit' : 'view')}
              className="h-8 rounded-md border bg-background px-2 text-xs"
              aria-label="Permission"
            >
              <option value="view">Can view</option>
              <option value="edit">Can edit</option>
            </select>
            <Button type="button" size="sm" className="ml-auto gap-1.5" disabled={busy || recipients.length === 0} onClick={() => void share()}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
              {recipients.length > 1 ? `Share with ${recipients.length}` : 'Share'}
            </Button>
          </div>
          {selected.length + typed.emails.length > MAX_SHARE_RECIPIENTS
            ? <p className="text-[11px] text-muted-foreground">Up to {MAX_SHARE_RECIPIENTS} people at a time.</p>
            : null}

          {shares.length ? (
            <div className="space-y-1 border-t pt-2">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Has access</p>
              {shares.map((row) => (
                <div key={row.shared_with_user_id} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  <span className="text-muted-foreground">{row.permission === 'edit' ? 'Can edit' : 'Can view'}</span>
                  <Button type="button" size="icon" variant="ghost" className="h-6 w-6" aria-label={`Remove ${row.name}`} onClick={() => void unshare(row.shared_with_user_id)}>
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          ) : null}

          {organizations.length ? (
            <div className="flex items-center gap-2 border-t pt-2">
              <span className="text-xs text-muted-foreground">Organization</span>
              <select
                value={organizationId ?? ''}
                disabled={tagging}
                onChange={(event) => void retag(event.target.value)}
                className="ml-auto h-8 max-w-[200px] rounded-md border bg-background px-2 text-xs"
                aria-label="Organization"
              >
                <option value="">None</option>
                {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
              </select>
            </div>
          ) : null}
          {organizationId ? <p className="text-[11px] text-muted-foreground">Every member of the organization can read this note.</p> : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
