import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { consumeTap, proposalTap, decisionForTap, proposalRequest, openSlots, manualSlot } from './proposals'

const id = '11111111-1111-4111-8111-111111111111'
const first = { start_time: '2027-01-15T20:00:00Z', end_time: '2027-01-15T20:30:00Z', id: 'a', status: 'proposed', rank: 0 }
const second = { ...first, id: 'b', rank: 1, start_time: '2027-01-16T20:00:00Z', end_time: '2027-01-16T20:30:00Z' }
const data = { kind: 'a2a_meeting_proposal', agent_message_id: id, proposal_start: first.start_time, proposal_end: first.end_time }

describe('NTF-025 notification actions', () => {
  it('answers the exact displayed range once, never a replacement or an ordinary tap', () => {
    const tap = proposalTap('MEETING_ACCEPT', { data })!
    expect(tap.id).toBe(id)
    expect(consumeTap(tap)).toBe(true)
    expect(consumeTap(tap)).toBe(false)
    expect(decisionForTap(tap, [second, { ...first, start_time: '2027-01-15T15:00:00-05:00' }])).toEqual({ decision: 'accept', candidateId: 'a' })
    expect(decisionForTap(tap, [second])).toBeNull()
    expect(proposalTap('tap', data)).toBeNull()
    expect(proposalTap('MEETING_ACCEPT', { ...data, kind: 'agent_approval' })).toBeNull()
    expect(proposalTap('MEETING_ACCEPT', { ...data, moveId: id })).toBeNull()
    expect(proposalTap('MEETING_DECLINE', { ...data, kind: 'a2a_scheduling_update', decision: 'accept' })).toBeNull()
    expect(proposalTap('MEETING_ACCEPT', { ...data, agent_message_id: '../' })).toBeNull()
    const untimed = { ...data, proposal_end: undefined }
    const open = proposalTap('MEETING_ACCEPT', untimed)!
    expect(open).toEqual({ id, action: 'open' })
    expect(decisionForTap(open, [first])).toBeNull()
    expect(proposalTap('MEETING_RESCHEDULE', untimed)?.action).toBe('suggest')
    expect(proposalTap('MEETING_ACCEPT', { data: { ...untimed, kind: 'meeting_request' } })?.action).toBe('open')
    expect(proposalTap('MEETING_RESCHEDULE', { ...untimed, kind: 'a2a_reschedule' })?.action).toBe('suggest')
    expect(decisionForTap(proposalTap('MEETING_DECLINE', untimed)!, [])).toEqual({ decision: 'decline' })
    expect(decisionForTap(proposalTap('MEETING_DECLINE', { ...data, kind: 'a2a_scheduling_update' })!, [])).toEqual({ decision: 'decline' })
    const suggest = proposalTap('MEETING_RESCHEDULE', data)!
    expect(suggest.action).toBe('suggest')
    expect(decisionForTap(suggest, [first])).toBeNull()
  })

  it('ranks only open times, hides closed offers and sends the selected candidate', () => {
    expect(openSlots('proposed', [second, { ...first, status: 'rejected' }, first])).toEqual([first, second])
    expect(openSlots('agreed', [first])).toEqual([])
    const old = { ...first, created_at: '2026-12-01T10:00:00Z' }
    const fresh = { ...second, created_at: '2026-12-02T10:00:00Z' }
    expect(openSlots('countered', [old, fresh])).toEqual([fresh])
    expect(openSlots('countered', [old, { ...fresh, status: 'rejected' }])).toEqual([])
    expect(proposalRequest(id, 'msg', [first, second], { decision: 'accept', candidateId: 'b' })).toMatchObject({
      path: '/api/agent-bookings/negotiations/' + id + '/respond', method: 'POST', body: { decision: 'accept', candidateId: 'b' },
    })
    expect(proposalRequest(null, 'msg', [first, second], { decision: 'accept', candidateId: 'b' })).toMatchObject({
      method: 'PATCH', path: '/api/agent/negotiate', body: { messageId: 'msg', acceptedTime: { start: second.start_time, end: second.end_time } },
    })
  })

  it('resolves a booking-only counter directly without treating its ID as an agent message', () => {
    const booking = { kind: 'a2a_scheduling_update', negotiation_id: id, decision: 'counter' }
    expect(proposalTap('MEETING_ACCEPT', booking)).toEqual({ id, bookingOnly: true, action: 'open' })
    expect(proposalTap('MEETING_DECLINE', booking)).toEqual({ id, bookingOnly: true, action: 'decline' })
    expect(proposalTap('MEETING_RESCHEDULE', booking)).toEqual({ id, bookingOnly: true, action: 'suggest' })
    expect(proposalTap('MEETING_ACCEPT', { ...booking, moveId: id })).toBeNull()
    expect(proposalTap('MEETING_ACCEPT', { ...booking, negotiation_id: '../' })).toBeNull()
    expect(readFileSync('mobile/src/screens/ContactsScreen.tsx', 'utf8')).toContain('bookingId={target.proposal.id}')
  })

  it('preserves meeting duration and sends a counter only after a time is chosen', () => {
    const slot = manualSlot('2028-01-10T09:15', 45)!
    expect(Date.parse(slot.end_time) - Date.parse(slot.start_time)).toBe(45 * 60000)
    expect(manualSlot('', 45)).toBeNull()
    expect(proposalRequest(id, 'msg', [], { decision: 'counter', slot }).body).toEqual({
      decision: 'counter', start: slot.start_time, end: slot.end_time, timezone: slot.timezone,
    })
  })

  it('registers foreground actions and connects the expanded card to the native listener', () => {
    const swift = readFileSync('ios/App/App/AppDelegate.swift', 'utf8')
    expect(swift).toContain('UNNotificationCategory(identifier: "SCHOLARCAL_PROPOSAL"')
    expect(swift).toContain('updated.update(with: proposal)')
    for (const name of ['ACCEPT', 'DECLINE', 'RESCHEDULE']) expect(swift).toContain('identifier: "MEETING_' + name + '"')
    expect(readFileSync('mobile/src/lib/native.ts', 'utf8')).toContain('proposalTap(actionId, data)')
    const contacts = readFileSync('mobile/src/screens/ContactsScreen.tsx', 'utf8')
    expect(contacts).toContain('setExpandedAgentId(targetId)')
    expect(contacts).toContain('<ProposalCard')
    expect(readFileSync('mobile/src/components/ProposalCard.tsx', 'utf8')).toContain('/counter-suggest')
  })
})

it('IOS-023 opens suggestions for Reschedule and accepts legacy buttons', () => {
  expect(proposalTap('MEETING_SUGGEST', data)).toEqual(proposalTap('MEETING_RESCHEDULE', { data }))
  expect(readFileSync('mobile/src/components/ProposalCard.tsx', 'utf8')).toContain("if (tap.action === 'suggest') { setEditing(true); void findTimes(); return }")
})
