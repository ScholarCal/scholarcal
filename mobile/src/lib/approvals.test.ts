import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { answerApproval, approvalTapFromPush, approvalToShow, holdApprovalTap, loadPendingApprovals, takeApprovalTaps } from './approvals'

const ID = '11111111-1111-4111-8111-000000000001'

describe('approvals on the phone (DEV-036/037)', () => {
  it('TC-DEV-036-02: a button gives a decision, a tap on the notification gives none, other pushes give nothing', () => {
    expect(approvalTapFromPush('APPROVE', { data: { kind: 'agent_approval', approval_id: ID, whole_text: '1' } })).toEqual({ id: ID, decision: 'approve' })
    expect(approvalTapFromPush('DECLINE', { kind: 'agent_approval', approval_id: ID, whole_text: '1' })).toEqual({ id: ID, decision: 'decline' })
    expect(approvalTapFromPush('tap', { kind: 'agent_approval', approval_id: ID, whole_text: '1' })).toEqual({ id: ID, decision: null })
    expect(approvalTapFromPush('APPROVE', { kind: 'event_reminder', event_id: ID })).toBeNull()
    expect(approvalTapFromPush('APPROVE', { kind: 'agent_approval', approval_id: '../devices' })).toBeNull()
    expect(approvalTapFromPush('APPROVE', undefined)).toBeNull()
    // A tap made while the app was closed waits for the screen, and is taken once.
    holdApprovalTap({ id: ID, decision: 'approve' })
    expect(takeApprovalTaps()).toEqual([{ id: ID, decision: 'approve' }])
    expect(takeApprovalTaps()).toEqual([])
  })

  it('TC-DEV-036-04: a button on a notification that cut the detail short does not answer; the app shows the full request', () => {
    expect(approvalTapFromPush('APPROVE', { kind: 'agent_approval', approval_id: ID, whole_text: '0' })).toEqual({ id: ID, decision: null })
    expect(approvalTapFromPush('DECLINE', { data: { kind: 'agent_approval', approval_id: ID, whole_text: '0' } })).toEqual({ id: ID, decision: null })
    // A notification that does not say it showed everything is treated as cut short.
    expect(approvalTapFromPush('APPROVE', { kind: 'agent_approval', approval_id: ID })).toEqual({ id: ID, decision: null })
  })

  it('TC-DEV-037-02: tapping a notification shows that request, not the oldest one', () => {
    const waiting = [{ id: 'old' }, { id: 'new' }]
    expect(approvalToShow(waiting, new Set(), 'new')).toEqual({ id: 'new' })
    expect(approvalToShow(waiting, new Set(), null)).toEqual({ id: 'old' })
    // The tapped one is answered or set aside: the next one waiting shows.
    expect(approvalToShow(waiting, new Set(['new']), 'new')).toEqual({ id: 'old' })
    expect(approvalToShow([{ id: 'old' }], new Set(), 'gone')).toEqual({ id: 'old' })
    expect(approvalToShow([], new Set(), 'new')).toBeUndefined()
  })

  it('TC-DEV-037-01: the app loads what is waiting and posts the answer to that one request', async () => {
    const request = vi.fn().mockResolvedValueOnce({ approvals: [{ id: ID }] }).mockResolvedValueOnce({})
    expect(await loadPendingApprovals(request as any)).toEqual([{ id: ID }])
    await answerApproval(request as any, ID, 'approve', 'ios')
    expect(request.mock.calls).toEqual([
      ['/api/approvals'],
      [`/api/approvals/${ID}`, { method: 'POST', body: JSON.stringify({ decision: 'approve', via: 'ios' }) }],
    ])
  })

  it('TC-DEV-036-03: the iPhone app registers Approve and Decline, both behind the unlocked phone; the app forwards the tap', () => {
    const root = path.resolve(__dirname, '../../..')
    const delegate = readFileSync(path.join(root, 'ios/App/App/AppDelegate.swift'), 'utf8')
    expect(delegate).toContain('UNNotificationCategory(identifier: "SCHOLARCAL_APPROVAL"')
    expect(delegate).toMatch(/UNNotificationAction\(identifier: "APPROVE", title: "Approve",\s+options: \[\.authenticationRequired, \.foreground\]\)/)
    expect(delegate).toMatch(/UNNotificationAction\(identifier: "DECLINE", title: "Decline",\s+options: \[\.authenticationRequired, \.foreground, \.destructive\]\)/)
    // The reminder category from NTF-016 is still registered.
    expect(delegate).toContain('UNNotificationCategory(identifier: "SCHOLARCAL_EVENT_REMINDER"')
    const native = readFileSync(path.join(root, 'mobile/src/lib/native.ts'), 'utf8')
    expect(native).toMatch(/addListener\('pushNotificationActionPerformed', \(\{ actionId, notification \}\)/)
    expect(native).toContain('approvalTapFromPush(actionId, data)')
    const app = readFileSync(path.join(root, 'mobile/src/App.tsx'), 'utf8')
    expect(app).toContain('<ApprovalPrompt />')
  })
})
