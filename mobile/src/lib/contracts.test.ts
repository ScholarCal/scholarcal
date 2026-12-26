import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { contractLink, contractTap, immediateAnswer } from './contracts'
import type { Detail } from '../../../src/components/contracts/ContractDetail'
const a = '11111111-1111-4111-8111-111111111111',
  b = '22222222-2222-4222-8222-222222222222'
const terms = {
  task: 'Review',
  deliverable: 'Notes',
  return_method: 'report_text' as const,
  limits: { no_spending: true, no_deleting: true, no_sending_mail: true, ask_before_out_of_scope: true },
  expiry: '2099-01-01T00:00:00.000Z',
  deadline: null,
  reply: null,
  reward_credits: null,
}
const c: Detail = {
  id: a,
  contract_request_id: b,
  current_version: 1,
  revision: 3,
  state: 'offered',
  sender_user_id: a,
  recipient_user_id: b,
  versions: [{ terms, terms_hash: 'a'.repeat(64), author_user_id: a }],
  events: [],
}
const data = { contract_id: a, kind: 'task_contract', revision: '3', whole_text: '1' }
it('TCT-028 opens the start choice on push acceptance and preserves direct decline and sender decisions', () => {
  const tap = contractTap('CONTRACT_ACCEPT', { data })!
  expect(tap.decision).toBe('accept')
  expect(immediateAnswer(tap, c, b)).toBeNull()
  const counter = { ...c, state: 'countered', versions: [{ ...c.versions[0], author_user_id: b }] }
  expect(immediateAnswer(tap, counter, a)).toBe('accept')
  expect(immediateAnswer(tap, { ...counter, revision: 4 }, a)).toBeNull()
  expect(immediateAnswer(tap, counter, b)).toBeNull()
})
it('TCT-008/009 only acts on a full current push, never a link, partial offer or counter for someone else', () => {
  const tap = contractTap('CONTRACT_DECLINE', { data })!
  expect(immediateAnswer(tap, c, b)).toBe('decline')
  expect(immediateAnswer(tap, c, a)).toBeNull()
  expect(immediateAnswer(tap, { ...c, revision: 4 }, b)).toBeNull()
  expect(
    immediateAnswer(
      tap,
      { ...c, versions: [{ ...c.versions[0], terms: { ...terms, task: 'x'.repeat(241) } }] },
      b
    )
  ).toBeNull()
  expect(contractTap('CONTRACT_DECLINE', data)?.decision).toBe('decline')
  expect(contractTap('CONTRACT_DECLINE', { ...data, whole_text: '0' })?.decision).toBeNull()
  expect(contractTap('CONTRACT_ACCEPT', { ...data, kind: 'contract_draft' })?.decision).toBeNull()
  expect(contractTap('tap', data)?.decision).toBeNull()
  expect(contractTap('tap', {...data,peer_name:'Ada'})?.peer).toBe('Ada')
  expect(contractLink('scholarcal://contracts/' + a + '?action=accept')?.decision).toBeNull()
  expect(contractTap('CONTRACT_ACCEPT', { ...data, contract_id: '../devices' })).toBeNull()
})
it('TCT-008/009 Modify opens the latest terms without answering, including for truncated offers', () => {
  for (const whole_text of ['1', '0']) {
    const tap = contractTap('CONTRACT_MODIFY', { data: { ...data, whole_text } })!
    expect(tap).toMatchObject({ id: a, revision: 3, modify: true, decision: null })
    expect(immediateAnswer(tap, c, b)).toBeNull()
    expect(immediateAnswer(tap, { ...c, revision: 4 }, b)).toBeNull()
  }
  for (const kind of ['contract_update', 'contract_draft']) {
    expect(contractTap('CONTRACT_MODIFY', { ...data, kind })?.modify).toBeFalsy()
  }
  expect(contractTap('CONTRACT_MODIFY', { ...data, contract_id: '../devices' })).toBeNull()
  expect(contractTap('tap', data)?.modify).toBeFalsy()
  expect(contractTap('MEETING_ACCEPT', data)?.modify).toBeFalsy()
})
it('TCT-008 all contract actions require unlock and the signing key stays on this device', () => {
  const swift = (name: string) =>
    readFileSync(new URL('../../../ios/App/App/' + name + '.swift', import.meta.url), 'utf8')
  for (const action of ['CONTRACT_ACCEPT', 'CONTRACT_DECLINE', 'CONTRACT_MODIFY'])
    expect(swift('AppDelegate')).toMatch(new RegExp(action + '[^)]+authenticationRequired, .foreground'))
  expect(swift('AppDelegate')).toMatch(/SCHOLARCAL_CONTRACT"[\s\S]*?actions: \[acceptContract, declineContract, modifyContract\]/)
  expect(swift('NextEventPlugin')).toContain('kSecAttrAccessibleWhenUnlockedThisDeviceOnly')
  expect(swift('NextEventPlugin')).toContain('registerPluginInstance(ContractOwnerPlugin())')
})
