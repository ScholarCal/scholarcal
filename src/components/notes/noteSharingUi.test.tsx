import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { NoteList } from './NoteList'
import {
  buildShareRecipients,
  isReadOnlyNote,
  MEETING_TAG_PRIVACY_COPY,
  notesListUrl,
  parseEmailList,
  sharedBadgeLabel,
  summarizeShareResults,
} from './noteSharingUi'
import { buildMeetingsQuery } from '@/components/meetings/meetingPagination'
import { writeupTitle } from '@/components/events/EventLinkedNotes'

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('ORG-011 note sharing UI helpers', () => {
  it('builds the list URL for mine, shared with me and one organization', () => {
    expect(notesListUrl({ view: 'mine', organizationId: null }, 1, 100)).toBe('/api/notes?limit=100&page=1')
    expect(notesListUrl({ view: 'shared', organizationId: null }, 2, 50)).toBe('/api/notes?limit=50&page=2&view=shared')
    expect(notesListUrl({ view: 'mine', organizationId: 'org-1' }, 1, 100)).toBe('/api/notes?limit=100&page=1&organization_id=org-1')
  })

  it('labels other people\'s notes and keeps view shares read-only', () => {
    expect(sharedBadgeLabel({ access: { role: 'view' }, author: { name: 'Fran' } })).toBe('Shared by Fran · view only')
    expect(sharedBadgeLabel({ access: { role: 'edit' }, author: { name: 'Fran' } })).toBe('Shared by Fran · can edit')
    expect(sharedBadgeLabel({ access: { role: 'author' } })).toBeNull()
    expect(sharedBadgeLabel({})).toBeNull()
    expect(isReadOnlyNote({ access: { role: 'view' } })).toBe(true)
    expect(isReadOnlyNote({ access: { role: 'edit' } })).toBe(false)
  })

  it('shares with several selected contacts plus typed emails in one request, deduped', () => {
    const contacts = [
      { id: 'c1', name: 'Fran', email: 'fran@example.com' },
      { id: 'c2', name: 'Sam', email: null },
      { id: 'c3', name: 'Lee', email: 'lee@example.com' },
    ]
    const typed = parseEmailList('FRAN@example.com, new@example.com;  oops')
    expect(typed).toEqual({ emails: ['fran@example.com', 'new@example.com'], invalid: ['oops'] })
    expect(buildShareRecipients(contacts, ['c1', 'c2', 'c3'], typed.emails, 'edit')).toEqual([
      { recipient: 'fran@example.com', permission: 'edit' },
      { recipient: 'Sam', permission: 'edit' },
      { recipient: 'lee@example.com', permission: 'edit' },
      { recipient: 'new@example.com', permission: 'edit' },
    ])
    const many = Array.from({ length: 60 }, (_, index) => `p${index}@example.com`)
    expect(buildShareRecipients([], [], many, 'view')).toHaveLength(50)
  })

  it('summarizes per-recipient results, naming who was not found', () => {
    expect(summarizeShareResults([
      { recipient: 'Fran', status: 'shared' },
      { recipient: 'Sam', status: 'shared' },
      { recipient: 'ghost@example.com', status: 'not_found' },
    ])).toEqual({ title: 'Shared with 2 people', detail: 'Not found on ScholarCal: ghost@example.com' })
    expect(summarizeShareResults([{ recipient: 'Fran', status: 'already_shared' }]).title).toBe('Already shared')
  })

  it('meetings: filters by organization and says tagging shares nothing', () => {
    expect(buildMeetingsQuery({ limit: 20, page: 1, organizationId: 'org-1' })).toBe('limit=20&page=1&organization_id=org-1')
    expect(buildMeetingsQuery({ limit: 20, page: 1 })).toBe('limit=20&page=1')
    expect(MEETING_TAG_PRIVACY_COPY).toContain('stay private to you')
    expect(source('src/components/meetings/MeetingOrganizationControls.tsx')).toContain('MEETING_TAG_PRIVACY_COPY')
    expect(source('app/(app)/meetings/page.tsx')).toContain('<MeetingOrganizationControls')
  })

  it('writeup titles name the event', () => {
    expect(writeupTitle('Review PR #12')).toBe('Writeup: Review PR #12')
    expect(writeupTitle('')).toBe('Writeup: event')
  })
})

describe('ORG-011 rendered pieces', () => {
  it('the notes list shows the "Shared with me" toggle, organization filter and author badge', () => {
    const html = renderToStaticMarkup(
      <NoteList
        notes={[{
          id: 'n1', title: 'Review notes', version: 1, created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z',
          excerpt: 'LGTM', access: { role: 'view' }, author: { id: 'u2', name: 'Fran' },
        }]}
        selectedId={null}
        creating={false}
        hasMore={false}
        loadingMore={false}
        onCreate={() => {}}
        onLoadMore={() => {}}
        onSelect={() => {}}
        scope={{ view: 'shared', organizationId: null }}
        organizations={[{ id: 'org-1', name: 'Acme' }]}
        onScopeChange={() => {}}
      />,
    )
    expect(html).toContain('Shared with me')
    expect(html).toContain('Acme')
    expect(html).toContain('Fran · view only')
  })

  it('the editor hides author-only controls for shared notes and makes view shares read-only', () => {
    const editor = source('src/components/notes/NoteWorkspaceEditor.tsx')
    expect(editor).toContain('editable={!readOnly}')
    expect(editor).toMatch(/\{isAuthor \? \(\s*<Button type="button" size="icon" variant="ghost" aria-label="Delete note"/)
    expect(editor).toContain('<NoteShareDialog')
    const dialog = source('src/components/notes/NoteShareDialog.tsx')
    expect(dialog).toContain('JSON.stringify({ recipients })')
    expect(dialog).toContain('<Checkbox')
    expect(dialog).toContain('Nobody is emailed')
  })

  it('the event detail shows linked notes with a one-line insertion', () => {
    const detail = source('src/components/EventDetailsDialog.tsx')
    expect(detail).toContain('<EventLinkedNotes key={`notes-${event.id}`} eventId={event.owned_user_event_id ?? event.id} eventTitle={event.title} />')
    const linked = source('src/components/events/EventLinkedNotes.tsx')
    expect(linked).toContain('Notes for this event')
    expect(linked).toContain('linked_event_id: eventId')
  })
})
