'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectTrigger, SelectValue, SelectItem } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Eye, EyeOff, Plus, Users, Share2, Loader2, Settings2, Link, Check } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import { ManageCalendarsPanel } from './ManageCalendarsPanel'
import { PERSONAL_CALENDAR_ID } from '@/lib/sharedCalendars/destination'
import { organizationCalendarLabel } from '@/lib/organizations/coreUi'

export { PERSONAL_CALENDAR_ID } from '@/lib/sharedCalendars/destination'

export interface SharedCalendar {
  id: string
  name: string
  color: string
  description?: string
  role: 'owner' | 'editor' | 'viewer'
  memberCount?: number
  calendar_type: 'personal' | 'collaborative' | 'work'
  default_member_visibility: boolean
  can_view_owner_calendar?: boolean
  /** ORG-003: set when the calendar belongs to an organization. */
  organization_id?: string | null
  organization_name?: string | null
}

interface SharedCalendarsSidebarProps {
  activeCalendarIds?: string[]
  onActiveCalendarIdsChange?: (calendarIds: string[]) => void
  onCalendarsChange?: (calendars: SharedCalendar[]) => void
}

export function SharedCalendarsSidebar({
  activeCalendarIds,
  onActiveCalendarIdsChange,
  onCalendarsChange,
}: SharedCalendarsSidebarProps) {
  const [calendars, setCalendars] = useState<SharedCalendar[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteCalendarId, setInviteCalendarId] = useState<string | null>(null)
  const [membersOpen, setMembersOpen] = useState(false)
  const [membersCalendarId, setMembersCalendarId] = useState<string | null>(null)
  const [manageOpen, setManageOpen] = useState(false)

  const visibleCalendarIds = activeCalendarIds ?? [PERSONAL_CALENDAR_ID, ...calendars.map((calendar) => calendar.id)]

  const fetchCalendars = async () => {
    try {
      const res = await fetch('/api/calendars', { credentials: 'include' })
      if (!res.ok) return
      const body = await res.json()
      const nextCalendars = body.calendars ?? []
      setCalendars(nextCalendars)
      onCalendarsChange?.(nextCalendars)
    } catch {
      // silent
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchCalendars()
  }, [])

  const toggleCalendar = (id: string) => {
    const next = visibleCalendarIds.includes(id)
      ? visibleCalendarIds.filter((calendarId) => calendarId !== id)
      : [...visibleCalendarIds, id]

    onActiveCalendarIdsChange?.(next)
  }

  return (
    <div className="space-y-2" data-tour="shared-calendars">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Calendars</h3>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setManageOpen(true)} title="Manage Calendars">
            <Settings2 className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setCreateOpen(true)} title="New Shared Calendar">
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Personal calendar */}
      <div className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent transition-colors">
        <button
          type="button"
          className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
          onClick={() => toggleCalendar(PERSONAL_CALENDAR_ID)}
          aria-label={visibleCalendarIds.includes(PERSONAL_CALENDAR_ID) ? 'Hide personal calendar' : 'Show personal calendar'}
        >
          {visibleCalendarIds.includes(PERSONAL_CALENDAR_ID) ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
        </button>
        <span className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
        <span className="flex-1 truncate">Personal</span>
      </div>

      {/* Shared calendars */}
      {loading ? (
        <div className="text-xs text-muted-foreground px-2 py-1">Loading...</div>
      ) : (
        calendars.map((cal) => (
          <div key={cal.id} className="flex items-center gap-1">
            <button
              type="button"
              className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => toggleCalendar(cal.id)}
              aria-label={visibleCalendarIds.includes(cal.id) ? `Hide ${cal.name}` : `Show ${cal.name}`}
            >
              {visibleCalendarIds.includes(cal.id) ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
            <div className="flex-1 flex items-center gap-2 px-2 py-1.5 text-sm rounded-md hover:bg-accent transition-colors text-left">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: cal.color }} />
              <span className="flex-1 truncate">{cal.name}</span>
              {organizationCalendarLabel(cal) ? (
                <span className="max-w-[40%] shrink truncate text-[10px] text-muted-foreground" title={`Organization: ${organizationCalendarLabel(cal)}`}>
                  {organizationCalendarLabel(cal)}
                </span>
              ) : null}
              <button
                type="button"
                className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => { setMembersCalendarId(cal.id); setMembersOpen(true) }}
                aria-label={`View members of ${cal.name}`}
                title="View members"
              >
                <Users className="h-3 w-3" />
              </button>
            </div>
            {cal.role === 'owner' && (
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                onClick={() => { setInviteCalendarId(cal.id); setInviteOpen(true) }}
              >
                <Share2 className="h-3 w-3" />
              </Button>
            )}
          </div>
        ))
      )}

      <CreateCalendarDialog
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => { setCreateOpen(false); fetchCalendars() }}
      />

      {inviteCalendarId && (
        <InviteDialog
          isOpen={inviteOpen}
          calendarId={inviteCalendarId}
          onClose={() => { setInviteOpen(false); setInviteCalendarId(null) }}
        />
      )}

      {membersCalendarId && (
        <MembersDialog
          isOpen={membersOpen}
          calendarId={membersCalendarId}
          calendarName={calendars.find((c) => c.id === membersCalendarId)?.name ?? 'Shared calendar'}
          onClose={() => { setMembersOpen(false); setMembersCalendarId(null) }}
        />
      )}

      <ManageCalendarsPanel
        isOpen={manageOpen}
        onClose={() => setManageOpen(false)}
        activeCalendarIds={visibleCalendarIds}
        onActiveCalendarIdsChange={onActiveCalendarIdsChange ?? (() => {})}
        calendars={calendars}
        onCalendarsChange={fetchCalendars}
      />
    </div>
  )
}

// ── Create Calendar Dialog ───────────────────────────────────────────────────

function CreateCalendarDialog({
  isOpen,
  onClose,
  onCreated,
}: {
  isOpen: boolean
  onClose: () => void
  onCreated: () => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState('#6366f1')
  const [calendarType, setCalendarType] = useState<'personal' | 'collaborative' | 'work'>('collaborative')
  const [defaultVisibility, setDefaultVisibility] = useState(false)
  const [creating, setCreating] = useState(false)

  const handleCreate = async () => {
    if (!name.trim()) return
    setCreating(true)
    try {
      const res = await fetch('/api/calendars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ 
          name: name.trim(), 
          color,
          calendar_type: calendarType,
          default_member_visibility: defaultVisibility
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to create')
      }
      toast({ title: 'Created', description: `Calendar "${name}" created.` })
      setName('')
      onCreated()
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed', variant: 'destructive' })
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[360px]">
        <DialogHeader>
          <DialogTitle>New Shared Calendar</DialogTitle>
          <DialogDescription>Create a calendar to share with others.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1">
            <Label className="text-xs">Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Team Projects"
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreate() }}
            />
          </div>
          
          <div className="space-y-1">
            <Label className="text-xs">Calendar Type</Label>
            <Select
              value={calendarType}
              onValueChange={(val: 'personal' | 'collaborative' | 'work') => setCalendarType(val)}
            >
              <SelectTrigger className="w-full text-xs">
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="personal">Personal</SelectItem>
                <SelectItem value="collaborative">Collaborative</SelectItem>
                <SelectItem value="work">Work/Org</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between py-1">
            <div className="space-y-0.5">
              <Label className="text-xs font-semibold">Default Member Visibility</Label>
              <p className="text-[10px] text-muted-foreground">New members can automatically see owner events.</p>
            </div>
            <Switch
              checked={defaultVisibility}
              onCheckedChange={setDefaultVisibility}
            />
          </div>

          <div className="flex items-center gap-3">
            <Label className="text-xs">Color</Label>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-8 w-8 rounded cursor-pointer border border-border"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleCreate} disabled={creating || !name.trim()} className="gap-1.5">
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Invite Dialog ────────────────────────────────────────────────────────────

function InviteDialog({
  isOpen,
  calendarId,
  onClose,
}: {
  isOpen: boolean
  calendarId: string
  onClose: () => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'editor' | 'viewer'>('viewer')
  const [inviting, setInviting] = useState(false)
  const [copying, setCopying] = useState(false)

  const handleCopyLink = async () => {
    setCopying(true)
    try {
      const res = await fetch(`/api/calendars/${calendarId}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ kind: 'link', role }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.invitation?.join_url) {
        throw new Error(body.error ?? 'Failed to create invite link')
      }
      await navigator.clipboard.writeText(body.invitation.join_url)
      toast({
        title: 'Link copied',
        description: 'This sign-in-required link can be used once and expires in 7 days.',
      })
      setTimeout(() => setCopying(false), 2000)
    } catch (err) {
      setCopying(false)
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to create invite link',
        variant: 'destructive',
      })
    }
  }

  const handleInvite = async () => {
    if (!email.trim()) return
    setInviting(true)
    try {
      const res = await fetch(`/api/calendars/${calendarId}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ kind: 'email', email: email.trim(), role }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to invite')
      }
      const body = await res.json()
      if (body.invitation?.join_url) {
        await navigator.clipboard.writeText(body.invitation.join_url).catch(() => undefined)
      }
      const roleLabel = role === 'editor' ? 'editor' : 'viewer'
      const roleArticle = role === 'editor' ? 'an' : 'a'
      const emailSent = body.delivery?.status === 'sent'
      toast({
        title: emailSent ? 'Invitation emailed' : 'Invitation link created',
        description: emailSent
          ? `${email} was invited as ${roleArticle} ${roleLabel}. The one-time link was also copied.`
          : body.delivery?.status === 'not_connected'
            ? `Connect Gmail or Outlook to email invitations. The ${roleLabel} link was copied so you can send it yourself.`
            : body.delivery?.status === 'failed'
              ? `Email delivery failed. The ${roleLabel} link was copied so you can send it yourself.`
              : `A one-time ${roleLabel} invitation for ${email} was created and copied.`,
        ...(emailSent ? {} : { variant: 'destructive' as const }),
      })
      setEmail('')
      onClose()
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed', variant: 'destructive' })
    } finally {
      setInviting(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[360px]">
        <DialogHeader>
          <DialogTitle>Invite to Calendar</DialogTitle>
          <DialogDescription>Share this calendar with someone by email.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1">
            <Label className="text-xs">Email</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@example.com"
              onKeyDown={(e) => { if (e.key === 'Enter') handleInvite() }}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Role</Label>
            <div className="flex gap-2">
              <Button
                variant={role === 'viewer' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setRole('viewer')}
              >
                Viewer
              </Button>
              <Button
                variant={role === 'editor' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setRole('editor')}
              >
                Editor
              </Button>
            </div>
          </div>
          <div className="pt-2 border-t border-border mt-3">
            <Button
              variant="outline"
              size="sm"
              className="w-full gap-1.5 text-xs font-semibold"
              onClick={() => void handleCopyLink()}
              disabled={copying}
            >
              {copying ? <Check className="h-3.5 w-3.5" /> : <Link className="h-3.5 w-3.5" />}
              {copying ? 'Link Copied!' : 'Copy Shareable Invite Link'}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleInvite} disabled={inviting || !email.trim()} className="gap-1.5">
            {inviting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
            Send Invite
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Members Dialog ───────────────────────────────────────────────────────────

type RosterMember = {
  userId: string
  email: string
  role: 'owner' | 'editor' | 'viewer'
  isOwner: boolean
  isSelf: boolean
  acceptedAt: string | null
}
type RosterInvitation = {
  email: string | null
  role: 'owner' | 'editor' | 'viewer'
  expiresAt: string | null
  isOpenLink: boolean
}

/**
 * Shows who actually has access to a shared calendar.
 *
 * Exists because there was previously no way to see this in the product. An
 * invite link was once accepted by a Hide My Email relay account rather than the
 * intended person, and the only symptom was "I cannot see the calendar". The
 * accepted address is therefore shown verbatim, and unbound invite links are
 * called out, because both are what make that mistake obvious at a glance.
 */
function MembersDialog({
  isOpen,
  calendarId,
  calendarName,
  onClose,
}: {
  isOpen: boolean
  calendarId: string
  calendarName: string
  onClose: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [members, setMembers] = useState<RosterMember[]>([])
  const [invitations, setInvitations] = useState<RosterInvitation[]>([])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    setLoading(true)
    setError(null)
    ;(async () => {
      try {
        const res = await fetch(`/api/calendars/${calendarId}/members`, { credentials: 'include' })
        if (!res.ok) throw new Error(res.status === 404 ? 'Calendar not found' : 'Could not load members')
        const body = await res.json()
        if (cancelled) return
        setMembers(body.members ?? [])
        setInvitations(body.invitations ?? [])
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load members')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [isOpen, calendarId])

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Members</DialogTitle>
          <DialogDescription>Who has access to {calendarName}.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          {loading && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading members...
            </div>
          )}

          {error && <div className="text-xs text-destructive">{error}</div>}

          {!loading && !error && members.map((m) => (
            <div key={m.userId} className="flex items-center gap-2 text-sm">
              <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="flex-1 truncate" title={m.email}>
                {m.email}
                {m.isSelf && <span className="ml-1 text-xs text-muted-foreground">(you)</span>}
              </span>
              <span className="text-xs text-muted-foreground capitalize shrink-0">
                {m.isOwner ? 'owner' : m.role}
              </span>
            </div>
          ))}

          {!loading && !error && invitations.length > 0 && (
            <div className="space-y-2 border-t pt-3">
              <div className="text-xs font-medium text-muted-foreground">Pending invitations</div>
              {invitations.map((inv, i) => (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <Link className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">
                    {inv.isOpenLink
                      ? <span className="text-amber-600 dark:text-amber-500">Anyone with the link</span>
                      : inv.email}
                  </span>
                  <span className="text-xs text-muted-foreground capitalize shrink-0">{inv.role}</span>
                </div>
              ))}
              {invitations.some((inv) => inv.isOpenLink) && (
                <p className="text-xs text-muted-foreground">
                  A link invitation can be accepted by whichever account opens it, including a
                  new one created with Hide My Email. Invite by email address to bind it to a
                  specific person.
                </p>
              )}
            </div>
          )}

          {!loading && !error && members.length === 0 && (
            <div className="text-xs text-muted-foreground">No members yet.</div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
