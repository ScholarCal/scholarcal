import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { applePushPayload } from '../../supabase/functions/_shared/pushPresentation'
import { ContractDetail, type Detail, turn } from '../../src/components/contracts/ContractDetail'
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
