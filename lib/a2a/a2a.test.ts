import { describe, expect, it } from 'vitest'
import { buildAgentCard } from './agentCard'
import { parseJsonRpc, rpcError, rpcResult } from './jsonrpc'
import {
  parseMeetingRequest,
  negotiationStateToTaskState,
  negotiationToTask,
} from './scheduleSkill'
import { RPC_INVALID_REQUEST } from './types'

describe('buildAgentCard', () => {
  it('TC-A2A-01: advertises the supported paired-agent skills and rpc url', () => {
    const card = buildAgentCard('https://scholarcal.com/')
    expect(card.url).toBe('https://scholarcal.com/api/a2a')
    expect(card.version).toBe('1.1.0')
    expect(card.skills.map((s) => s.id)).toEqual([
      'schedule_meeting',
      'share_availability',
      'reschedule',
      'cancel',
      'delegate_task',
    ])
    expect(card.security).toEqual([{ clawdentity: [] }])
    expect(card.capabilities.streaming).toBe(false)
  })
})

describe('parseJsonRpc', () => {
  it('TC-A2A-02: accepts a valid request', () => {
    const parsed = parseJsonRpc({ jsonrpc: '2.0', id: 1, method: 'message/send', params: {} })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.request.method).toBe('message/send')
  })

  it('TC-A2A-03: rejects wrong version / missing method', () => {
    expect(parseJsonRpc({ jsonrpc: '1.0', id: 1, method: 'x' })).toMatchObject({ ok: false })
    expect(parseJsonRpc({ jsonrpc: '2.0', id: 1 })).toMatchObject({ ok: false })
    const bad = parseJsonRpc('nope')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.error.code).toBe(RPC_INVALID_REQUEST)
  })

  it('TC-A2A-04: result/error framing', () => {
    expect(rpcResult(7, { a: 1 })).toEqual({ jsonrpc: '2.0', id: 7, result: { a: 1 } })
    expect(rpcError(7, -32001, 'nope')).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32001, message: 'nope' } })
  })
})

describe('parseMeetingRequest', () => {
  it('TC-A2A-05: reads a structured data part', () => {
    const req = parseMeetingRequest({
      parts: [{ kind: 'data', data: { targetEmail: 'a@b.com', title: 'Sync', durationMinutes: 45, preferredTimeOfDay: 'morning' } }],
    })
    expect(req).toMatchObject({ targetEmail: 'a@b.com', title: 'Sync', durationMinutes: 45, preferredTimeOfDay: 'morning' })
  })

  it('TC-A2A-06: falls back to scraping free text', () => {
    const req = parseMeetingRequest({
      parts: [{ kind: 'text', text: 'Book 60 minutes with alex@fau.edu on 2026-07-15, mornings' }],
    })
    expect(req?.targetEmail).toBe('alex@fau.edu')
    expect(req?.durationMinutes).toBe(60)
    expect(req?.preferredDates).toEqual(['2026-07-15'])
    expect(req?.preferredTimeOfDay).toBe('morning')
  })

  it('TC-A2A-07: returns null without a target email', () => {
    expect(parseMeetingRequest({ parts: [{ kind: 'text', text: 'no email here' }] })).toBeNull()
  })

  it('TC-A2A-08: defaults duration to 30 minutes', () => {
    expect(parseMeetingRequest({ parts: [{ kind: 'text', text: 'meet a@b.com' }] })?.durationMinutes).toBe(30)
  })
})

describe('negotiation → task', () => {
  it('TC-A2A-09: maps statuses to A2A task states', () => {
    expect(negotiationStateToTaskState('agreed')).toBe('completed')
    expect(negotiationStateToTaskState('declined')).toBe('failed')
    expect(negotiationStateToTaskState('cancelled')).toBe('failed')
    expect(negotiationStateToTaskState('open')).toBe('working')
  })

  it('TC-A2A-10: builds a task from a negotiation', () => {
    const task = negotiationToTask({
      id: 'neg-1',
      conversation_id: 'conv-1',
      status: 'agreed',
      agreed_time_start: '2026-07-15T15:00:00Z',
      agreed_time_end: '2026-07-15T15:30:00Z',
    })
    expect(task).toMatchObject({
      id: 'neg-1',
      contextId: 'conv-1',
      kind: 'task',
      status: { state: 'completed' },
      metadata: { agreedTimeStart: '2026-07-15T15:00:00Z' },
    })
  })
})
