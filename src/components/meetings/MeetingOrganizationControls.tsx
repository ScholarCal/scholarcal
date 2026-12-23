'use client'

import React, { useEffect, useState } from 'react'

import { useToast } from '@/components/ui/use-toast'
import { MEETING_TAG_PRIVACY_COPY } from '@/components/notes/noteSharingUi'

type Organization = { id: string; name: string }

/** Organizations the user can tag with; empty for people in none (then nothing renders). */
export function useTaggableOrganizations(): Organization[] {
  const [organizations, setOrganizations] = useState<Organization[]>([])
  useEffect(() => {
    void fetch('/api/notes/organizations', { credentials: 'include' })
      .then((response) => response.ok ? response.json() : { organizations: [] })
      .then((body) => setOrganizations(Array.isArray(body.organizations) ? body.organizations : []))
      .catch(() => {})
  }, [])
  return organizations
}

/**
 * ORG-008 / ORG-011: a compact organization filter for the meetings list and
 * a tag control for the selected meeting. Tagging shares nothing.
 */
export function MeetingOrganizationControls({
  organizations,
  filter,
  onFilterChange,
  meetingId,
  meetingOrganizationId,
  onTagged,
}: {
  organizations: Organization[]
  filter: string | null
  onFilterChange: (organizationId: string | null) => void
  meetingId: string | null
  meetingOrganizationId: string | null
  onTagged: (meetingId: string, organizationId: string | null) => void
}) {
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  if (organizations.length === 0) return null

  const tag = async (value: string) => {
    if (!meetingId) return
    const organizationId = value || null
    setSaving(true)
    try {
      const response = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: organizationId }),
      })
      if (!response.ok) throw new Error('Could not tag this meeting.')
      onTagged(meetingId, organizationId)
    } catch (cause) {
      toast({ title: 'Meeting not tagged', description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <select
        value={filter ?? ''}
        onChange={(event) => onFilterChange(event.target.value || null)}
        className="h-7 rounded-md border bg-background px-1.5"
        aria-label="Filter meetings by organization"
      >
        <option value="">All meetings</option>
        {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
      </select>
      {meetingId ? (
        <label className="flex items-center gap-1.5" title={MEETING_TAG_PRIVACY_COPY}>
          <span className="text-muted-foreground">Selected meeting:</span>
          <select
            value={meetingOrganizationId ?? ''}
            disabled={saving}
            onChange={(event) => void tag(event.target.value)}
            className="h-7 rounded-md border bg-background px-1.5"
            aria-label="Tag the selected meeting with an organization"
          >
            <option value="">No organization</option>
            {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select>
        </label>
      ) : null}
      {meetingId && meetingOrganizationId ? <span className="text-muted-foreground">{MEETING_TAG_PRIVACY_COPY}</span> : null}
    </div>
  )
}
