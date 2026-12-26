import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { applePushPayload } from '../../supabase/functions/_shared/pushPresentation'
import { ContractDetail, type Detail, turn } from '../../src/components/contracts/ContractDetail'
import { ContractNotificationActions as WebActions } from '../../src/components/contracts/ContractNotificationActions'
import { ContractNavContext } from '../../src/components/contracts/ContractsNav'
import { ContractNotificationActions as PhoneActions } from '../../mobile/src/components/ContractNotificationActions'
import { contractTap } from '../../mobile/src/lib/contracts'
import { contractActions } from './notificationActions'
import { local, scheduleChoice } from '../../src/components/contracts/ContractSchedule'
import { requestStep } from './steps'
import type { DeviceRecord } from '@/lib/devices/types'
import type { Snapshot } from './state'

const id = '11111111-1111-4111-8111-111111111111'
const task = {
  task: 'Review',
  limits: { no_spending: true, no_sending_mail: true, no_deleting: true, ask_before_out_of_scope: true },
  reward_credits: 0,
}
const detail = {
  id,
  sender_user_id: 'a',
  recipient_user_id: 'b',
  current_version: 1,
  revision: 2,
  state: 'offered',
  events: [],
  versions: [{ terms: task, author_user_id: 'a' }],
} as unknown as Detail
const screen = (state: string, user: string) =>
  renderToStaticMarkup(<ContractDetail user={user} c={{ ...detail, state }} busy={false} write={vi.fn()} />)
it('TCT-028 offers both starts only to recipients, including after a deleted block', () => {
  const offered = screen('offered', 'b')
  expect(offered).toContain('Start now')
  expect(offered).toContain('Schedule')
  expect(screen('accepted', 'b')).toContain('Schedule')
  expect(screen('in_progress', 'b')).not.toContain('Schedule')
  const counter = { ...detail, state: 'countered', versions: [{ ...detail.versions[0], author_user_id: 'b' }] }
  const answer = renderToStaticMarkup(<ContractDetail user="a" c={counter} busy={false} write={vi.fn()} />)
  expect(answer).toContain('Accept')
  expect(answer).not.toContain('Start now')
  expect(answer).not.toContain('Schedule')
  const held = { ...detail, state: 'accepted', dispatch_held: true }
  const resume = renderToStaticMarkup(<ContractDetail user="b" c={held} busy={false} write={vi.fn()} />)
  expect(resume).toContain('Accepted, not scheduled')
  expect(resume).toContain('Start now')
  expect(resume).toContain('Schedule')
})
it('TCT-028 converts local time to UTC, retaining the full estimate and checking both ends', () => {
  const start = '2099-08-01T08:00:00.000Z'
  const deadline = '2099-08-01T08:45:00.000Z'
  const time = local(start)
  expect(scheduleChoice(id, time, 45, deadline)).toEqual({
    calendar_id: id,
    starts_at: start,
    duration_minutes: 45,
  })
  for (const invalid of [0, 0.5, 46, 1441]) expect(scheduleChoice(id, time, invalid, deadline)).toBeNull()
  expect(scheduleChoice('', time, 30, deadline)).toBeNull()
  expect(scheduleChoice(id, '', 30, deadline)).toBeNull()
  expect(scheduleChoice(id, local('2000-01-01T00:00:00Z'), 30, null)).toBeNull()
})
it('TCT-029 displays the scheduled instant in the sender’s local time without schedule controls', () => {
  const scheduled_for = '2099-08-01T08:00:00.000Z'
  const scheduled = { ...detail, state: 'accepted', scheduled_for }
  const render = (user: string) =>
    renderToStaticMarkup(<ContractDetail user={user} c={scheduled} busy={false} write={vi.fn()} />)
  expect(render('a')).toContain('Scheduled for')
  expect(render('a')).toContain(new Date(scheduled_for).toLocaleString())
  expect(render('a')).not.toContain('Reschedule')
  expect(render('a')).not.toContain('Start now')
  expect(render('b')).toContain('Reschedule')
})
it('TCT-008/009 reserves time sensitive buttons for offers and counters', () => {
  const push = (kind: string) =>
    applePushPayload({ title: 'Ada', body: 'Review', data: { kind, contract_id: id } }).aps
  expect(push('task_contract')).toMatchObject({
    category: 'SCHOLARCAL_CONTRACT',
    'interruption-level': 'time-sensitive',
    'thread-id': 'scholarcal:' + id,
  })
  for (const kind of ['contract_update', 'contract_draft']) expect(push(kind).category).toBeUndefined()
})
it('TCT-008/009 both bells expose the same actions only for identified offers and counters', () => {
  const nav = { contracts: [], status: 'ready' as const, open: vi.fn() }
  const render = (kind: string, contract_id = id) => {
    const payload = { kind, contract_id, whole_text: '1', revision: '2' }
    const onOpen = vi.fn()
    return [
      renderToStaticMarkup(
        <ContractNavContext.Provider value={{ nav, setNav: vi.fn() }}>
          <WebActions payload={payload} onOpen={onOpen} />
        </ContractNavContext.Provider>
      ),
      renderToStaticMarkup(<PhoneActions payload={payload} onOpen={onOpen} />),
    ]
  }
  for (const html of render('task_contract')) {
    expect(html.match(/<button/g)).toHaveLength(3)
    for (const label of ['Accept', 'Decline', 'Modify']) expect(html).toContain('>' + label + '</button>')
    expect(html).not.toContain('disabled')
  }
  for (const kind of ['contract_draft', 'contract_update', 'agent_approval']) expect(render(kind)).toEqual(['', ''])
  expect(render('task_contract', '-'.repeat(36))).toEqual(['', ''])
  expect(nav.open).not.toHaveBeenCalled()
  for (const { action, identifier } of contractActions) {
    const tap = contractTap(identifier, { kind: 'task_contract', contract_id: id, whole_text: '1', revision: '2' })
    expect(tap).toMatchObject({ id, decision: action === 'modify' ? null : action, modify: action === 'modify' })
  }
})
it('TCT-008/009 Modify opens the existing editor only on the signed-in party’s turn and never submits', () => {
  const write = vi.fn()
  const offer = {
    ...detail,
    versions: [{
      ...detail.versions[0],
      terms: { ...detail.versions[0].terms, deliverable: 'A summary', reply: 'Prior note' },
    }],
  }
  const show = (c: Detail, user: string) =>
    renderToStaticMarkup(<ContractDetail c={c} user={user} initialAction="modify" busy={false} write={write} />)
  const html = show(offer, 'b')
  expect(html).toContain('Send counter')
  expect(html).toContain('>Review</textarea>')
  expect(html).toContain('>A summary</textarea>')
  expect(html).not.toContain('>Prior note</textarea>')
  expect(show(offer, 'a')).not.toContain('Send counter')
  expect(show({ ...offer, state: 'accepted' }, 'b')).not.toContain('Send counter')
  const counter = { ...offer, state: 'countered', versions: [{ ...offer.versions[0], author_user_id: 'b' }] }
  expect(show(counter, 'a')).toContain('Send counter')
  expect(show(counter, 'b')).not.toContain('Send counter')
  expect(write).not.toHaveBeenCalled()
})
it('TCT-008/009 mounts contract actions and passes Modify through both authenticated review screens', () => {
  const source = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
  for (const file of ['src/components/notifications/NotificationBell.tsx', 'mobile/src/components/NotificationCenter.tsx']) {
    expect(source(file)).toContain('<ContractNotificationActions')
  }
  expect(source('mobile/src/components/ContractPrompt.tsx')).toContain("initialAction={tap?.modify ? 'modify' : undefined}")
  expect(source('src/components/contracts/ContractInbox.tsx')).toContain('initialAction={initialAction}')
})
it('TCT-010 only the answering party sees decisions, including receipt and reopening', () => {
  for (const label of [
    'Accept',
    'Decline',
    'Modify',
    'No spending',
    'No deleting',
    'No sending mail',
    'Ask before',
    'display only',
  ])
    expect(screen('offered', 'b')).toContain(label)
  expect(turn(detail, 'a')).toBeNull()
  expect(screen('countered', 'a')).not.toContain('Modify')
  expect(screen('delivered', 'a')).toContain('Received')
  expect(screen('delivered', 'a')).toContain('Not what I asked')
  expect(screen('delivered', 'b')).not.toContain('Received')
})
it('TCT-013 only the owner gets the publication button', () => {
  expect(screen('draft', 'a')).toContain('Send contract')
  expect(screen('draft', 'b')).not.toContain('Send contract')
})
const c = { ...detail, state: 'in_progress', claimed_by_device_id: id } as unknown as Snapshot
const device = { id, user_id: 'b' } as DeviceRecord
const input = { contract_request_id: id, revision: 2, body: 'Exact action', kind: 'question' }
it.each(['spend', 'delete', 'send_mail'])(
  'TCT-017 routes %s to the worker owner and fails closed',
  async (step) => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: { approval: { id, status: 'declined' } } })
    expect(await requestStep({ ...input, step }, c, 'b', device, { request })).toMatchObject({
      approval: { allowed: false },
    })
    expect(request).toHaveBeenCalledWith(
      { userId: 'b', device },
      expect.objectContaining({ requestId: id, detail: input.body }),
      expect.any(Date)
    )
    await expect(requestStep({ ...input, step }, c, 'a', device, { request })).rejects.toThrow(
      'DEVICE_REQUIRED'
    )
    expect(request).toHaveBeenCalledTimes(1)
  }
)
it('TCT-017 converts scope changes to questions without asking for permission to act', async () => {
  const request = vi.fn()
  expect(await requestStep({ ...input, step: 'out_of_scope' }, c, 'b', device, { request })).toEqual({
    question: input,
  })
  expect(request).not.toHaveBeenCalled()
})
it('TCT-014 flags missing machines without blocking acceptance', () => {
  const html = renderToStaticMarkup(
    <ContractDetail c={{ ...detail, recipient_has_machine: false }} user="b" busy={false} write={vi.fn()} />
  )
  expect(html).toContain('no verified computer')
  expect(html).toContain('/download')
  expect(html).toContain('Accept')
})
it('TCT-017 never authorizes a machine without the current claim', async () => {
  const request = vi.fn()
  for (const claim of [null, 'different'])
    await expect(
      requestStep({ ...input, step: 'delete' }, { ...c, claimed_by_device_id: claim }, 'b', device, { request })
    ).rejects.toThrow('DEVICE_REQUIRED')
  expect(request).not.toHaveBeenCalled()
})
