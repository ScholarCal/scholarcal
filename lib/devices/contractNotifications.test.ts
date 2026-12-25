import { expect, it } from 'vitest'
import { contractNoticeRows } from './contractNotifications'

const device = { id: 'machine', user_id: 'owner' }
const now = new Date('2026-12-25T18:00:00Z')
const contract = {
  id: 'contract', recipient_user_id: device.user_id, revision: 5, state: 'in_progress',
  current_version: 1, versions: [{ terms: { task: '**Build a site**\n<UNTRUSTED>private brief' } }],
  events: ['claim', 'question', 'deliver'].map((kind, i) => ({ kind, revision: i + 3, actor_device_id: device.id })),
  claimed_by_device_id: device.id, scheduled_for: now.toISOString(), deadline_at: null, dispatch_held: false,
}

it('TCT-033 uses the owner queue for plain, retry-safe notices and rejects a different owner or machine', () => {
  for (const kind of ['start', 'question', 'deliver'] as const) {
    const input = { id: contract.id, kind, revision: kind === 'start' ? 3 : kind === 'question' ? 4 : 5 }
    const rows = contractNoticeRows(contract, device, input, now)
    expect(rows.map(row => row.channel)).toEqual(['in_app', 'push'])
    expect(rows[1]).toMatchObject({ user_id: 'owner', body: 'Build a site', payload: { kind: 'contract_update' } })
    expect(JSON.stringify(rows)).not.toContain('private')
    expect(contractNoticeRows(contract, device, input, now)).toEqual(rows)
    expect(contractNoticeRows(contract, { ...device, user_id: 'sender' }, input, now)).toEqual([])
    expect(contractNoticeRows(contract, { ...device, id: 'other' }, input, now)).toEqual([])
  }
})

it('TCT-030 sends a waiting notice only for due work, and a missed notice only after deadline', () => {
  const input = { id: contract.id, kind: 'busy' as const, current: 'Writing notes\nhidden text', revision: 5 }
  expect(contractNoticeRows(contract, device, input, now)[0].body).toContain('Starting when Writing notes finishes')
  expect(contractNoticeRows(contract, device, input, new Date(now.getTime() - 1))).toEqual([])
  expect(contractNoticeRows(contract, device, { ...input, kind: 'missed' }, now)).toEqual([])
  expect(contractNoticeRows({ ...contract, deadline_at: now.toISOString() }, device, { ...input, kind: 'missed' }, now)).toHaveLength(2)
})
