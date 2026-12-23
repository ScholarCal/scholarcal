'use client'

import { useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Eye,
  EyeOff,
  Settings2,
  Trash2,
  LogOut,
  Lock,
  Users,
  Building2,
  Loader2,
  Check,
  CalendarDays
} from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import { SharedCalendar, PERSONAL_CALENDAR_ID } from './SharedCalendarsSidebar'
import { organizationCalendarLabel } from '@/lib/organizations/coreUi'

interface ManageCalendarsPanelProps {
  isOpen: boolean
  onClose: () => void
  activeCalendarIds: string[]
  onActiveCalendarIdsChange: (ids: string[]) => void
  calendars: SharedCalendar[]
  onCalendarsChange: () => void
}

export function ManageCalendarsPanel({
  isOpen,
  onClose,
  activeCalendarIds,
  onActiveCalendarIdsChange,
  calendars,
  onCalendarsChange,
}: ManageCalendarsPanelProps) {
  const [editingCalendarId, setEditingCalendarId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState('#6366f1')
  const [editType, setEditType] = useState<'personal' | 'collaborative' | 'work'>('collaborative')
  const [editDefaultVisibility, setEditDefaultVisibility] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Normalise visibility list
  const visibleCalendarIds = activeCalendarIds ?? [PERSONAL_CALENDAR_ID, ...calendars.map(c => c.id)]

  const toggleCalendarVisibility = (id: string) => {
    const next = visibleCalendarIds.includes(id)
      ? visibleCalendarIds.filter(cid => cid !== id)
      : [...visibleCalendarIds, id]
    onActiveCalendarIdsChange(next)
  }

  // Categories
  const personalCalendars = calendars.filter(c => c.calendar_type === 'personal')
  const collaborativeCalendars = calendars.filter(c => c.calendar_type === 'collaborative' || !c.calendar_type)
  const workCalendars = calendars.filter(c => c.calendar_type === 'work')

  const startEdit = (calendar: SharedCalendar) => {
    setEditingCalendarId(calendar.id)
    setEditName(calendar.name)
    setEditColor(calendar.color)
    setEditType(calendar.calendar_type ?? 'collaborative')
    setEditDefaultVisibility(calendar.default_member_visibility ?? false)
  }

  const handleUpdateSettings = async (id: string) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/calendars/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: editName.trim(),
          color: editColor,
          calendar_type: editType,
          default_member_visibility: editDefaultVisibility,
        }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to update settings')
      }

      toast({ title: 'Success', description: 'Calendar settings updated.' })
      setEditingCalendarId(null)
      onCalendarsChange()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to update settings',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleToggleMutualVisibility = async (calendar: SharedCalendar, checked: boolean) => {
    try {
      const res = await fetch(`/api/calendars/${calendar.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          can_view_owner_calendar: checked,
        }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to update sharing setting')
      }

      toast({
        title: 'Sharing Updated',
        description: checked 
          ? `You are now sharing visibility with the owner.`
          : `Stopped sharing visibility with the owner.`,
      })
      onCalendarsChange()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to update sharing setting',
        variant: 'destructive',
      })
    }
  }

  const handleDeleteOrLeave = async (calendar: SharedCalendar) => {
    setDeletingId(calendar.id)
    try {
      const res = await fetch(`/api/calendars/${calendar.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Action failed')
      }

      toast({
        title: calendar.role === 'owner' ? 'Calendar Deleted' : 'Calendar Left',
        description: calendar.role === 'owner' 
          ? `Calendar "${calendar.name}" has been permanently deleted.`
          : `You have left "${calendar.name}".`,
      })
      
      // Remove from active calendar list
      onActiveCalendarIdsChange(visibleCalendarIds.filter(cid => cid !== calendar.id))
      onCalendarsChange()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Action failed',
        variant: 'destructive',
      })
    } finally {
      setDeletingId(null)
    }
  }

  const renderCalendarRow = (cal: SharedCalendar) => {
    const isEditing = editingCalendarId === cal.id
    const isDeleting = deletingId === cal.id
    const isVisible = visibleCalendarIds.includes(cal.id)

    return (
      <div key={cal.id} className="border border-border/60 rounded-xl p-3 bg-card hover:shadow-sm transition-all space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-3 h-3 rounded-full shrink-0 shadow-sm"
              style={{ backgroundColor: cal.color }}
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate text-card-foreground">{cal.name}</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground capitalize">
                  {cal.role}
                </span>
                {organizationCalendarLabel(cal) && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-primary/10 text-primary truncate max-w-[10rem]" title="Organization calendar: every member can edit">
                    {organizationCalendarLabel(cal)}
                  </span>
                )}
                {cal.memberCount !== undefined && cal.memberCount > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    • {cal.memberCount} member{cal.memberCount > 1 ? 's' : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
          
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              onClick={() => toggleCalendarVisibility(cal.id)}
              title={isVisible ? 'Hide Calendar' : 'Show Calendar'}
            >
              {isVisible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 text-muted-foreground/60" />}
            </Button>
            
            {cal.role === 'owner' ? (
              <Button
                variant={isEditing ? 'secondary' : 'ghost'}
                size="icon"
                className="h-8 w-8"
                onClick={() => isEditing ? setEditingCalendarId(null) : startEdit(cal)}
              >
                <Settings2 className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-destructive hover:bg-destructive/10"
                disabled={isDeleting}
                onClick={() => handleDeleteOrLeave(cal)}
                title="Leave Calendar"
              >
                {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              </Button>
            )}
          </div>
        </div>

        {/* Edit Panel for Calendar Owner */}
        {isEditing && (
          <div className="pt-3 border-t border-border/50 space-y-3 animate-in fade-in slide-in-from-top-1 duration-150">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Calendar Name</Label>
              <Input
                value={editName}
                onChange={e => setEditName(e.target.value)}
                placeholder="Calendar Name"
                className="h-8 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Calendar Type</Label>
                <Select
                  value={editType}
                  onValueChange={(val: 'personal' | 'collaborative' | 'work') => setEditType(val)}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="personal">Personal</SelectItem>
                    <SelectItem value="collaborative">Collaborative</SelectItem>
                    <SelectItem value="work">Work/Org</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={editColor}
                    onChange={e => setEditColor(e.target.value)}
                    className="h-8 w-8 rounded cursor-pointer border border-border bg-transparent p-0"
                  />
                  <span className="text-xs text-muted-foreground font-mono uppercase">{editColor}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="space-y-0.5">
                <Label className="text-xs font-semibold">Default Member Visibility</Label>
                <p className="text-[10px] text-muted-foreground">New members can automatically see owner events.</p>
              </div>
              <Switch
                checked={editDefaultVisibility}
                onCheckedChange={setEditDefaultVisibility}
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1.5">
              <Button
                variant="destructive"
                size="sm"
                className="h-8 text-xs font-semibold"
                disabled={isDeleting}
                onClick={() => handleDeleteOrLeave(cal)}
              >
                {isDeleting ? <Loader2 className="h-3 w-3 animate-spin mr-1.5" /> : <Trash2 className="h-3 w-3 mr-1.5" />}
                Delete Calendar
              </Button>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs font-semibold"
                  onClick={() => setEditingCalendarId(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="h-8 text-xs font-semibold"
                  disabled={saving || !editName.trim()}
                  onClick={() => handleUpdateSettings(cal.id)}
                >
                  {saving ? <Loader2 className="h-3 w-3 animate-spin mr-1.5" /> : <Check className="h-3 w-3 mr-1.5" />}
                  Save
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Visibility Setting for Non-Owner Members */}
        {cal.role !== 'owner' && (
          <div className="pt-2.5 border-t border-border/50 flex items-center justify-between">
            <div className="space-y-0.5">
              <Label className="text-[11px] font-semibold">Mutual Event Sharing</Label>
              <p className="text-[9px] text-muted-foreground">Allow owner to view your personal calendar blocks.</p>
            </div>
            <Switch
              checked={cal.can_view_owner_calendar ?? false}
              onCheckedChange={(checked) => handleToggleMutualVisibility(cal, checked)}
            />
          </div>
        )}
      </div>
    )
  }

  return (
    <Sheet open={isOpen} onOpenChange={onClose}>
      <SheetContent side="right" className="w-full sm:max-w-md flex flex-col h-full bg-background border-l border-border shadow-2xl p-6">
        <SheetHeader className="pb-4 border-b border-border">
          <SheetTitle className="text-xl font-bold flex items-center gap-2 text-foreground">
            <CalendarDays className="h-5 w-5 text-primary" />
            Manage Calendars
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground text-left">
            Configure visibility, permissions, and settings for your personal and shared calendars.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto py-4 space-y-6 pr-1">
          {/* PERSONAL GROUP */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider">Personal Calendars</h4>
            </div>
            
            {/* Primary Personal Calendar */}
            <div className="border border-border/60 rounded-xl p-3 bg-card hover:shadow-sm transition-all flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-3 h-3 rounded-full shrink-0 bg-primary shadow-sm" />
                <div>
                  <p className="text-sm font-semibold truncate text-card-foreground">Primary Calendar</p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">Default personal schedule</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={() => toggleCalendarVisibility(PERSONAL_CALENDAR_ID)}
              >
                {visibleCalendarIds.includes(PERSONAL_CALENDAR_ID) ? (
                  <Eye className="h-4 w-4" />
                ) : (
                  <EyeOff className="h-4 w-4 text-muted-foreground/60" />
                )}
              </Button>
            </div>

            {/* Custom personal type calendars */}
            {personalCalendars.map(renderCalendarRow)}
          </div>

          {/* COLLABORATIVE GROUP */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Users className="h-3.5 w-3.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider">Collaborative Calendars</h4>
            </div>
            
            {collaborativeCalendars.length === 0 ? (
              <div className="text-xs text-muted-foreground/80 italic pl-1">
                No shared collaborative calendars.
              </div>
            ) : (
              collaborativeCalendars.map(renderCalendarRow)
            )}
          </div>

          {/* WORK GROUP */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Building2 className="h-3.5 w-3.5" />
              <h4 className="text-xs font-bold uppercase tracking-wider">Work / Org Calendars</h4>
            </div>
            
            {workCalendars.length === 0 ? (
              <div className="text-xs text-muted-foreground/80 italic pl-1">
                No work organization calendars.
              </div>
            ) : (
              workCalendars.map(renderCalendarRow)
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-border flex justify-end">
          <Button onClick={onClose} size="sm" className="font-semibold">
            Done
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
