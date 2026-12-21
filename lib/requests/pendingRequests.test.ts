import { describe, expect, it } from 'vitest'
import {
  normalizeMeetingRequest,
  normalizeA2AMeetingRequest,
  normalizeCalendarInvite,
  type PendingRequest,
} from './pendingRequests'

describe('normalizeMeetingRequest', () => {
  it('TC-REQ-01: maps a pending meeting_proposal message to a unified request', () => {
    const req = normalizeMeetingRequest({
      id: 'msg-1',
      fromDisplayName: 'Alice AI',
      subject: 'Coffee sync',
      negotiationId: 'neg-1',
      payload: {
        title: 'Coffee sync',
        proposedTimes: [{ start: '2026-07-13T15:00:00Z', end: '2026-07-13T15:30:00Z' }],
      },
    })

    expect(req).toEqual<PendingRequest>({
      kind: 'meeting',
      id: 'msg-1',
      title: 'Coffee sync',
      from: 'Alice AI',
      subtitle: expect.stringContaining('Jul'),
      acceptRef: { messageId: 'msg-1' },
      proposedTimes: [{ id: '0', start: '2026-07-13T15:00:00Z', end: '2026-07-13T15:30:00Z' }],
    })
  })

  it('TC-REQ-02: falls back to negotiation subject and a generic time line', () => {
    const req = normalizeMeetingRequest({
      id: 'msg-2',
      fromDisplayName: 'Bob AI',
      subject: 'Project review',
      negotiationId: 'neg-2',
      payload: { proposedTimes: [] },
    })
    expect(req.title).toBe('Project review')
    expect(req.subtitle).toMatch(/proposed a meeting/i)
  })
})

describe('normalizeA2AMeetingRequest', () => {
  it('maps a durable paired-agent proposal to an actionable request', () => {
    const req = normalizeA2AMeetingRequest({
      id: 'request-1',
      negotiationId: 'negotiation-1',
      localAgentId: 'did:local',
      fromDisplayName: 'Storm',
      title: 'FaceTime with Storm and Blake',
      durationMinutes: 60,
      candidates: [{ id: 'slot-1', start: '2026-09-18T13:00:00Z', end: '2026-09-18T14:00:00Z' }],
    })

    expect(req).toEqual<PendingRequest>({
      kind: 'meeting',
      id: 'request-1',
      title: 'FaceTime with Storm and Blake',
      from: 'Storm',
      subtitle: expect.stringContaining('Sep'),
      acceptRef: {
        a2aRequestId: 'request-1',
        negotiationId: 'negotiation-1',
        candidateId: 'slot-1',
        localAgentId: 'did:local',
      },
      proposedTimes: [{ id: 'slot-1', start: '2026-09-18T13:00:00Z', end: '2026-09-18T14:00:00Z' }],
      durationMinutes: 60,
    })
  })
})

describe('normalizeCalendarInvite', () => {
  it('TC-REQ-03: maps a pending calendar membership to a unified request', () => {
    const req = normalizeCalendarInvite({
      calendar_id: 'cal-1',
      calendar_name: "Alice's Study Group",
      owner_name: 'Alice',
      role: 'viewer',
    })

    expect(req).toEqual<PendingRequest>({
      kind: 'calendar_invite',
      id: 'cal-1',
      title: "Alice's Study Group",
      from: 'Alice',
      subtitle: 'Invited you to view this shared calendar',
      acceptRef: { calendarId: 'cal-1' },
    })
  })

  it('TC-REQ-04: reflects editor role in the subtitle', () => {
    const req = normalizeCalendarInvite({
      calendar_id: 'cal-2',
      calendar_name: 'Team',
      owner_name: null,
      role: 'editor',
    })
    expect(req.from).toBe('Someone')
    expect(req.subtitle).toMatch(/edit/i)
  })
})
