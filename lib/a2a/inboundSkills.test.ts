import { describe, expect, it } from 'vitest'
import { parseInboundSkillRequest } from './inbound'

const message = (data: Record<string, unknown>) => ({
  role: 'user',
  messageId: 'message-1',
  parts: [{ kind: 'data' as const, data }],
})

describe('parseInboundSkillRequest', () => {
  it('parses privacy-preserving candidate availability checks', () => {
    expect(parseInboundSkillRequest(message({
      skill: 'share_availability',
      candidateTimes: [{
        start: '2026-07-15T14:00:00.000Z',
        end: '2026-07-15T14:30:00.000Z',
      }],
      timezone: 'America/New_York',
    }))).toMatchObject({ skill: 'share_availability', timezone: 'America/New_York' })
  })

  it('parses reviewable reschedule and scoped cancel requests', () => {
    expect(parseInboundSkillRequest(message({
      skill: 'reschedule',
      negotiationId: '11111111-1111-4111-8111-111111111111',
      proposedTimes: [{
        start: '2026-07-16T14:00:00.000Z',
        end: '2026-07-16T14:30:00.000Z',
      }],
    }))).toMatchObject({ skill: 'reschedule' })
    expect(parseInboundSkillRequest(message({
      skill: 'cancel',
      negotiationId: '11111111-1111-4111-8111-111111111111',
      reason: 'Plans changed',
    }))).toMatchObject({ skill: 'cancel', reason: 'Plans changed' })
  })

  it('parses task delegation without accepting an execution payload', () => {
    expect(parseInboundSkillRequest(message({
      skill: 'delegate_task',
      title: 'Review project outline',
      instructions: 'Read the outline and leave comments.',
      priority: 'high',
      dueAt: '2026-07-20T17:00:00.000Z',
    }))).toEqual({
      skill: 'delegate_task',
      title: 'Review project outline',
      instructions: 'Read the outline and leave comments.',
      priority: 'high',
      dueAt: '2026-07-20T17:00:00.000Z',
    })
    expect(parseInboundSkillRequest(message({
      skill: 'delegate_task',
      title: 'Run this',
      command: 'rm -rf /',
    }))).toEqual({ skill: 'delegate_task', title: 'Run this', priority: 'medium' })
  })

  it('rejects unsupported skills and invalid time ranges', () => {
    expect(parseInboundSkillRequest(message({ skill: 'unknown' }))).toBeNull()
    expect(parseInboundSkillRequest(message({
      skill: 'share_availability',
      candidateTimes: [{
        start: '2026-07-15T14:30:00.000Z',
        end: '2026-07-15T14:00:00.000Z',
      }],
    }))).toBeNull()
  })
})
