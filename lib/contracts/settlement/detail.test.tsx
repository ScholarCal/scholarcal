import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ContractDetail, type Detail } from '../../../src/components/contracts/ContractDetail'
import { EscrowSummary } from '../../../src/components/contracts/EscrowPanel'
import { actions, type Agreement } from './policy'
import type { EscrowStatus } from './reader'
import { offers } from './config'

const reward = {
  amount: '2000000',
  chain_id: 84532 as const,
  request_id: 'offer',
  token: '0x' + '1'.repeat(40),
  board: '0x' + '2'.repeat(40),
}
const detail: Detail = {
  id: 'id',
  revision: 1,
  contract_request_id: 'offer',
  state: 'offered',
  sender_user_id: 'sender',
  recipient_user_id: 'recipient',
  current_version: 1,
  events: [],
  versions: [
    {
      author_user_id: 'sender',
      terms_hash: 'a'.repeat(64),
      terms: {
        reward,
        task: 'Read',
        deliverable: 'Notes',
        return_method: 'report_text',
        reply: null,
        deadline: null,
        reward_credits: 3,
        expiry: '2099-01-01T00:00:00.000Z',
        limits: {
          no_spending: true,
          no_deleting: true,
          no_sending_mail: true,
          ask_before_out_of_scope: true,
        },
      },
    },
  ],
}

it('TCT-026 keeps RPC credentials and other cohort members out of the composer', () => {
  const pairs = [{ peer_id: 'recipient' }, { peer_id: 'another' }]
  vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'true')
  vi.stubEnv('CONTRACTS_TESTNET_USER_IDS', 'sender, recipient, stranger')
  vi.stubEnv('JOBBOARD_ADDRESS', reward.board)
  vi.stubEnv('ESCROW_TOKEN_ADDRESS', reward.token)
  vi.stubEnv('BASE_SEPOLIA_RPC_URL', 'https://private.invalid/secret')
  try {
    expect(offers('sender', pairs)).toEqual({
      peers: ['recipient'],
      board: reward.board,
      token: reward.token,
    })
    expect(offers('another', pairs)).toBeUndefined()
    vi.stubEnv('CONTRACTS_TESTNET_SETTLEMENT', 'false')
    expect(offers('sender', pairs)).toBeUndefined()
  } finally {
    vi.unstubAllEnvs()
  }
})

it('TCT-026 explains missing wallets on the shared acceptance screen and keeps decline available', () => {
  const show = (settlement: Detail['settlement']) =>
    renderToStaticMarkup(
      <ContractDetail c={{ ...detail, settlement }} user="recipient" busy={false} write={vi.fn()} />
    )
  const html = show('wallets_required')
  expect(html).toContain('2 USDC (Base Sepolia test)')
  expect(html).toContain('3 (display only)')
  expect(html).toContain('no real value')
  expect(html).toContain('linked Ethereum wallet')
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Accept/)
  expect(html).toContain('<button>Decline')
  expect(show('ready')).not.toMatch(/<button[^>]*disabled[^>]*>Accept/)
  expect(show('disabled')).not.toContain('Fund escrow')
})

it('TCT-028/029 renders only permitted settlement actions, independent of v1 closure', () => {
  function screen(user: string, state: Agreement['state'], chain: EscrowStatus) {
    const c = { ...detail, state } as unknown as Agreement
    const allowed = actions(c, user, chain, true)
    return renderToStaticMarkup(
      <EscrowSummary view={{ ...chain, actions: allowed }} busy={false} run={vi.fn()} />
    )
  }
  expect(screen('sender', 'accepted', { status: 'unfunded' })).toContain('Fund escrow (testnet)')
  expect(screen('recipient', 'accepted', { status: 'unfunded' })).not.toContain('<button')
  expect(screen('recipient', 'delivered', { status: 'funded' })).toContain('Deliver on-chain')
  expect(screen('sender', 'delivered', { status: 'funded' })).not.toContain('<button')
  const closed = screen('sender', 'accepted_delivery', { status: 'delivered' })
  expect(closed).toContain('Release payment')
  expect(closed).toContain('Dispute')
  expect(screen('recipient', 'accepted_delivery', { status: 'delivered' })).not.toContain('<button')
  expect(screen('sender', 'delivered', { status: 'delivered' })).not.toContain('Release payment')
  expect(screen('recipient', 'accepted_delivery', { status: 'paid', unreviewed: true })).toContain(
    'Paid - unreviewed'
  )
  expect(screen('sender', 'accepted_delivery', { status: 'mismatch' })).not.toContain('<button')
  expect(screen('sender', 'cancelled', { status: 'unfunded' })).not.toContain('<button')
})
