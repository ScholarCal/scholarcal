import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { invitationDestination } from '../../mobile/src/lib/invitationDestination'
import { InvitationNoticeButtons, RequestDecisionButtons } from '../../src/components/notifications/InvitationButtons'
import { answerNotification, invitationTap, loadAssignedEvent, separateNotices } from './notificationInvitation'
import { normalizeCalendarInvite, normalizeEventInvite, normalizeMeetingRequest } from './pendingRequests'
import { InvitationActions } from './invitationActions'
import { EventAssignmentService } from '../organizations/assignments'
import { ids, seedOrgDb } from '../organizations/assignmentsTestSeed'

const id = '11111111-1111-4111-8111-111111111111'
const contact = { kind: 'contact_request_received', request_id: id }
const event = { kind: 'calendar_invitation_received', invitation_id: id }
const assignment = { kind: 'event_assignment', assignment_id: id, event_id: ids.review }
const slot = { start: '2099-04-08T10:00:00Z', end: '2099-04-08T10:45:00Z' }
const message = { id, fromDisplayName: 'Sam', subject: 'Review', negotiationId: null }
const source = (file: string) => readFileSync(file, 'utf8')

describe('NTF-027 invitation actions', () => {
  it.each([
    ['CONTACT_ACCEPT', contact, '/api/contacts/requests/' + id + '/accept'],
    ['CONTACT_DECLINE', { kind: 'contact_request', contact_request_id: id }, '/api/contacts/requests/' + id + '/decline'],
    ['EVENT_ACCEPT', event, '/api/calendar-invitations/' + id + '/accept'],
    ['EVENT_DECLINE', { ...event, kind: 'calendar_invitation' }, '/api/calendar-invitations/' + id + '/decline'],
  ] as const)('routes %s with the authenticated transport', async (actionId, payload, path) => {
    const tap = invitationTap(actionId, { data: payload })!
    expect(invitationTap(actionId, payload)).toEqual(tap)
    expect(invitationDestination(tap)).toEqual({ tab: 'contacts', entityId: id, invitation: tap })
    const request = vi.fn().mockResolvedValue({})
    if (tap.action === 'reschedule') throw new Error('Expected an answer')
    await answerNotification(request, tap.invitation, tap.action)
    expect(request).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST', body: '{}' }))
  })

  it.each([['EVENT_ACCEPT', 'in_progress'], ['EVENT_DECLINE', 'declined']] as const)(
    'uses only the assignment ID and guards late %s taps', async (action, status) => {
      const tap = invitationTap(action, assignment)!
      const request = vi.fn().mockResolvedValue({ success: true })
      if (tap.action === 'reschedule') throw new Error('Expected an answer')
      await answerNotification(request, tap.invitation, tap.action)
      expect(request).toHaveBeenCalledWith('/api/assignments', expect.objectContaining({ method: 'PATCH' }))
      expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ id, status, from_invitation: true })
      const service = new EventAssignmentService(seedOrgDb())
      const saved = await service.assign(ids.ethan, ids.review, { assignee: ids.fran })
      const assignedId = saved.assignment.id
      await expect(service.setMyStatus(ids.ethan, assignedId, status, true)).rejects.toThrow()
      await expect(service.setMyStatus(ids.fran, assignedId, status, true)).resolves.toMatchObject({ status })
      await expect(service.setMyStatus(ids.fran, assignedId, status, true)).rejects.toThrow()
      await service.setMyStatus(ids.fran, assignedId, 'done')
      await expect(service.setMyStatus(ids.fran, assignedId, status, true)).rejects.toThrow()
    })

  it('opens the invited event or assigned calendar event without carrying an answer', async () => {
    expect(invitationDestination(invitationTap('EVENT_RESCHEDULE', event)!)).toEqual({ tab: 'contacts', entityId: id })
    expect(invitationDestination(invitationTap('EVENT_RESCHEDULE', assignment)!))
      .toEqual({ tab: 'calendar', entityId: ids.review, assignedEvent: true })
    const service = new EventAssignmentService(seedOrgDb())
    await service.assign(ids.ethan, ids.review, { assignee: ids.fran })
    const data = await service.listForEvent(ids.fran, ids.review)
    const request = vi.fn().mockResolvedValue({ data })
    expect(await loadAssignedEvent(request, ids.review)).toMatchObject({ id: ids.review })
    expect(request).toHaveBeenCalledWith('/api/events/' + ids.review + '/assignments')
    expect(data.event).not.toHaveProperty('user_id')
    expect((await service.listForEvent(ids.ethan, ids.review)).event).toBeUndefined()
    await expect(loadAssignedEvent(request, ids.job)).rejects.toThrow('no longer available')
  })

  it('never treats a normal tap, malformed ID, completed update or another category as an answer', () => {
    for (const action of ['tap', 'dismiss', undefined, 'CONTACT_RESCHEDULE', 'MEETING_ACCEPT', 'EVENT_ACCEPT']) {
      expect(invitationTap(action, contact)).toBeNull()
    }
    expect(invitationTap('CONTACT_DECLINE', event)).toBeNull()
    expect(invitationTap('CONTACT_ACCEPT', { ...contact, kind: 'contact_request_accepted' })).toBeNull()
    expect(invitationTap('EVENT_ACCEPT', { ...event, invitation_id: '../other' })).toBeNull()
    expect(invitationTap('EVENT_ACCEPT', { ...assignment, event_id: undefined })).toBeNull()
    expect(invitationTap('EVENT_ACCEPT', { ...assignment, kind: 'event_work_item' })).toBeNull()
  })

  it('requires unlock and foreground for each registered action and keeps the authenticated native callback wired', () => {
    const swift = source('ios/App/App/AppDelegate.swift')
    for (const [category, name, actions] of [
      ['CONTACT_REQUEST', 'contactRequest', ['CONTACT_ACCEPT', 'CONTACT_DECLINE']],
      ['EVENT_INVITATION', 'eventInvitation', ['EVENT_ACCEPT', 'EVENT_DECLINE', 'EVENT_RESCHEDULE']],
      ['CONTRACT', 'contract', ['CONTRACT_ACCEPT', 'CONTRACT_DECLINE', 'CONTRACT_MODIFY']],
      ['PROPOSAL', 'proposal', ['MEETING_ACCEPT', 'MEETING_DECLINE', 'MEETING_RESCHEDULE']],
    ] as const) {
      const identifiers = actions.map(action => {
        const binding = swift.match(new RegExp('let (\\w+) = UNNotificationAction\\(identifier: "' + action + '"[^)]*options: \\[([^\\]]+)'))
        expect(binding?.[2]).toContain('.authenticationRequired')
        expect(binding?.[2]).toContain('.foreground')
        return binding?.[1]
      })
      expect(swift.replace(/\s+/g, ' ')).toContain('let ' + name + ' = UNNotificationCategory(identifier: "SCHOLARCAL_' + category + '", actions: [' + identifiers.join(', ') + ']')
      expect(swift).toContain('updated.update(with: ' + name + ')')
    }
    expect(source('mobile/src/lib/native.ts')).toContain('invitationTap(actionId, data)')
    expect(source('mobile/src/App.tsx')).toContain('answerNotification(apiJson, tap.invitation, tap.action)')
  })

  it('renders only applicable buttons in the shared web and iPhone cards', () => {
    const renderNotice = (payload: Record<string, unknown>) =>
      renderToStaticMarkup(<InvitationNoticeButtons payload={payload} onAnswered={vi.fn()} />)
    const renderRequest = (item: ReturnType<typeof normalizeMeetingRequest>) =>
      renderToStaticMarkup(<RequestDecisionButtons item={item} busy={false} onDecision={vi.fn()} onCounter={vi.fn()} />)
    const meeting = renderRequest(normalizeMeetingRequest({ ...message, payload: { proposedTimes: [slot] } }))
    const untimed = renderRequest(normalizeMeetingRequest({ ...message, payload: null }))
    const invite = renderRequest(normalizeEventInvite({ id, event_title: 'Review', sender_name: 'Sam', proposed_start_time: slot.start }))
    for (const html of [renderNotice(assignment), invite, meeting, untimed]) {
      expect(html.match(/>(Accept|Decline|Reschedule)</g)).toEqual(['>Accept<', '>Decline<', '>Reschedule<'])
    }
    expect(untimed).toMatch(/disabled=""[^>]*>Accept/)
    expect(meeting).not.toContain('disabled=""')
    expect(renderNotice(contact).match(/>(Accept|Decline|Reschedule)</g)).toEqual(['>Accept<', '>Decline<'])
    expect(renderNotice({ ...contact, kind: 'contact_request_accepted' })).toBe('')
    expect(renderRequest(normalizeCalendarInvite({ id, calendar_id: id, calendar_name: 'Team', owner_name: null, role: 'viewer' }))).not.toContain('Reschedule')
    const web = source('src/components/notifications/NotificationBell.tsx')
    const phone = source('mobile/src/components/NotificationCenter.tsx')
    for (const bell of [web, phone]) {
      expect(bell).toContain('<InvitationNoticeButtons')
      expect(bell).toContain('<ContractNotificationActions')
    }
    expect(web).toContain('<RequestDecisionButtons')
    expect(phone).toContain('<InvitationInbox request={apiJson}')
    expect(source('src/components/notifications/InvitationInbox.tsx')).toContain('<RequestDecisionButtons')
  })

  it('shows each active request once without hiding receipts or paired clashes', () => {
    const request = normalizeMeetingRequest({ ...message, payload: null })
    const notices = [
      { kind: 'a2a_meeting_proposal', agent_message_id: id },
      { kind: 'a2a_scheduling_update', negotiation_id: id, decision: 'decline' },
      { kind: 'paired_clash', negotiation_id: id },
      { kind: 'meeting_request', agent_message_id: 'another' },
    ].map(payload => ({ id: payload.kind, title: '', body: '', status: 'sent' as const, scheduled_for: '', payload }))
    expect(separateNotices(notices, [request])).toEqual(notices.slice(1))
    expect(separateNotices(notices, [])).toEqual(notices)
  })

  it('answers the selected counter time, preserves duration, and refuses untimed acceptance', async () => {
    const request = vi.fn().mockResolvedValue({ success: true })
    const actions = new InvitationActions(request)
    const item = normalizeMeetingRequest({ ...message, payload: { alternativeTimes: [
      { start: 'bad', end: 'bad' }, slot, { start: '2099-04-09T10:00:00Z', end: '2099-04-09T10:45:00Z' },
    ] } })
    expect(item.proposedTimes).toHaveLength(2)
    await actions.respond(item, 'accept', '2')
    expect(request).toHaveBeenCalledWith('/api/agent/negotiate', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ messageId: id, decision: 'accept',
      acceptedTime: { start: '2099-04-09T10:00:00Z', end: '2099-04-09T10:45:00Z' } })
    await actions.counter(item, slot.start)
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ messageId: id, decision: 'counter',
      counterTimes: [{ start: '2099-04-08T10:00:00.000Z', end: '2099-04-08T10:45:00.000Z' }] })
    const untimed = normalizeMeetingRequest({ ...message, payload: null })
    await expect(actions.respond(untimed, 'accept')).rejects.toThrow('Choose')
    await actions.respond(untimed, 'decline')
    expect(request).toHaveBeenCalledTimes(3)
    expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ messageId: id, decision: 'decline' })
  })
})
