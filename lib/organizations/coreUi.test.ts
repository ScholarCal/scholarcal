import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  inviteSuggestions,
  inviteValueForContact,
  assignableRoles,
  attachableCalendars,
  canEditMember,
  canLeaveOrganization,
  canManageOrganization,
  inviteBody,
  organizationCalendarLabel,
  organizationRoleLabel,
} from './coreUi'

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('ORG-011 organization settings helpers', () => {
  it('TC-ORG-011-01: role labels and pending state', () => {
    expect(organizationRoleLabel('admin')).toBe('Admin')
    expect(organizationRoleLabel('member', true)).toBe('Member · invited')
    expect(canManageOrganization('owner')).toBe(true)
    expect(canManageOrganization('admin', true)).toBe(false)
    expect(canManageOrganization('member')).toBe(false)
  })

  it('TC-ORG-011-02: role controls mirror the server rules', () => {
    expect(assignableRoles('owner')).toEqual(['owner', 'admin', 'member', 'viewer'])
    expect(assignableRoles('admin')).toEqual(['admin', 'member', 'viewer'])
    expect(assignableRoles('member')).toEqual([])
    expect(canEditMember('admin', 'owner', false)).toBe(false)
    expect(canEditMember('admin', 'member', false)).toBe(true)
    expect(canEditMember('owner', 'owner', true)).toBe(false)
    expect(canEditMember('member', 'member', false)).toBe(false)
  })

  it('TC-ORG-011-03: the only owner gets no Leave button', () => {
    expect(canLeaveOrganization('owner', [{ role: 'owner', pending: false }, { role: 'owner', pending: true }])).toBe(false)
    expect(canLeaveOrganization('owner', [{ role: 'owner', pending: false }, { role: 'owner', pending: false }])).toBe(true)
    expect(canLeaveOrganization('member', [{ role: 'owner', pending: false }])).toBe(true)
  })

  it('TC-ORG-011-04: one invite box takes an email or a contact name', () => {
    expect(inviteBody(' Fran@Example.com ', 'member')).toEqual({ email: 'fran@example.com', role: 'member' })
    expect(inviteBody('Fran', 'admin')).toEqual({ contact: 'Fran', role: 'admin' })
    expect(inviteBody('  ', 'member')).toBeNull()
  })

  it('TC-ORG-011-05: only owned, unattached calendars can be added; org calendars get a label', () => {
    const calendars = [
      { id: 'a', role: 'owner', organization_id: null },
      { id: 'b', role: 'editor', organization_id: null },
      { id: 'c', role: 'owner', organization_id: 'org' },
    ]
    expect(attachableCalendars(calendars).map(c => c.id)).toEqual(['a'])
    expect(organizationCalendarLabel({ organization_id: 'org', organization_name: 'Xynprize' })).toBe('Xynprize')
    expect(organizationCalendarLabel({ organization_id: 'org', organization_name: null })).toBe('Organization')
    expect(organizationCalendarLabel({ organization_id: null })).toBeNull()
  })

  it('TC-ORG-011-06: Settings has an Organizations tab wired to the panel', () => {
    const page = source('src/components/settings/SettingsPage.tsx')
    expect(page).toContain("'organizations',")
    expect(page).toContain('<TabsTrigger value="organizations">Organizations</TabsTrigger>')
    expect(page).toContain('<OrganizationsSettings />')
    // Existing tabs are untouched.
    for (const tab of ['General', 'Integrations', 'Calendar Feed', 'AI Rules', 'API Keys', 'Billing']) expect(page).toContain(`>${tab}</TabsTrigger>`)
  })

  it('TC-ORG-011-07: the panel lists, creates, invites, accepts/declines, changes roles, removes, leaves and attaches calendars', () => {
    const panel = source('src/components/settings/OrganizationsSettings.tsx')
    expect(panel).toMatch(/^'use client'/)
    expect(panel).toContain("import React")
    for (const call of [
      "call('/api/organizations', 'GET')",
      "call('/api/organizations', 'POST', { name })",
      '/accept`, \'POST\'',
      '/decline`, \'POST\'',
      "`${base}/members`, 'POST', body",
      "`${base}/members/${member.user_id}`, 'PATCH'",
      "`${base}/members/${member.user_id}`, 'DELETE'",
      "`${base}/members/${myUserId}`, 'DELETE'",
      "`${base}/calendars`, 'POST', { calendar_id: attachId }",
      "call(base, 'DELETE')",
    ]) expect(panel, call).toContain(call)
    expect(panel).toContain('Invite anyone by email')
    expect(panel).toContain('Resend')
    expect(panel).toContain('Revoke')
  })

  it('TC-ORG-011-08: calendar lists show the organization name on organization calendars', () => {
    for (const file of ['src/components/SharedCalendarsSidebar.tsx', 'src/components/ManageCalendarsPanel.tsx']) {
      expect(source(file), file).toContain('organizationCalendarLabel(cal)')
    }
    expect(source('src/components/SharedCalendarsSidebar.tsx')).toContain('organization_name?: string | null')
  })
  it('TC-ORG-011-41: invite suggestions are alphabetical, match name words or email, and skip members', () => {
    const contacts = [
      { id: '1', name: 'Zed Moss', email: 'zed@example.com' },
      { id: '2', name: 'fran', email: 'fran@example.com' },
      { id: '3', name: 'Alicia Pairman', email: 'alicia@example.com' },
      { id: '4', name: 'Francesca Dumary', email: null },
      { id: '5', name: null, email: 'bob@example.com' },
    ]
    expect(inviteSuggestions(contacts, '').map(c => c.id)).toEqual(['3', '5', '2', '4', '1'])
    expect(inviteSuggestions(contacts, 'fr').map(c => c.id)).toEqual(['2', '4'])
    expect(inviteSuggestions(contacts, 'dum').map(c => c.id)).toEqual(['4'])
    expect(inviteSuggestions(contacts, 'BOB@').map(c => c.id)).toEqual(['5'])
    expect(inviteSuggestions(contacts, 'fr', ['FRAN@example.com']).map(c => c.id)).toEqual(['4'])
    expect(inviteSuggestions(contacts, '', [], 2)).toHaveLength(2)
  })

  it('TC-ORG-011-42: picking a suggestion fills the saved email, else the contact name', () => {
    expect(inviteValueForContact({ id: '2', name: 'fran', email: 'fran@example.com' })).toBe('fran@example.com')
    expect(inviteValueForContact({ id: '4', name: 'Francesca Dumary', email: null })).toBe('Francesca Dumary')
  })

  it('TC-ORG-011-43: the invite box loads saved contacts and shows a keyboard-navigable suggestion list', () => {
    const panel = readFileSync(join(process.cwd(), 'src/components/settings/OrganizationsSettings.tsx'), 'utf8')
    // The contacts load and outside-click close live in OrganizationDetail, which owns the invite box state.
    expect(panel.slice(panel.indexOf('function OrganizationDetail'))).toContain("fetch('/api/contacts?limit=100'")
    expect(panel.slice(0, panel.indexOf('function OrganizationDetail'))).not.toContain('inviteBoxRef')
    expect(panel).toContain('inviteSuggestions(contacts, invitee, detail.members.map(member => member.email))')
    expect(panel).toContain('role="listbox"')
    expect(panel).toMatch(/ArrowDown[\s\S]*ArrowUp[\s\S]*Escape/)
    expect(panel).toContain('pickSuggestion(suggestions[activeSuggestion])')
  })
  it('TC-ORG-011-44: organization settings can create a new work calendar straight into the organization', () => {
    const panel = readFileSync(join(process.cwd(), 'src/components/settings/OrganizationsSettings.tsx'), 'utf8')
    expect(panel).toContain("call('/api/calendars', 'POST', { name, color: newCalendarColor, calendar_type: 'work', organization_id: organizationId })")
    expect(panel).toContain('New calendar')
    expect(panel).toContain('Add one of your shared calendars')
  })
})
