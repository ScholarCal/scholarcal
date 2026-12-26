import { describe, expect, it } from 'vitest'
import { createPublicClient, custom, toFunctionSelector, zeroHash, zeroAddress, type Hex } from 'viem'
import { erc20Abi, jobBoardAbi } from './abi'
import { readEscrow } from './reader'

// Selectors independently derived from ScholarNode 33b2404 JobBoard.sol with ethers.id.
it('matches the directed token overload and review signatures in Solidity', () => {
  expect(
    jobBoardAbi.filter((item) => item.type === 'function').map((item) => toFunctionSelector(item))
  ).toEqual([
    '0xfc0c546a',
    '0x2329e48c',
    '0x877fbc65',
    '0x379607f5',
    '0xd9b42a7f',
    '0x9c7b664b',
    '0x93cdd68b',
    '0xde847ff8',
    '0x459b860e',
  ])
  expect(toFunctionSelector(erc20Abi[0])).toBe('0x095ea7b3')
})

const address = (n: number): Hex => ('0x' + String(n).repeat(40)) as Hex
const hash = (n: number): Hex => ('0x' + String(n).repeat(64)) as Hex
const expected = {
  board: address(1),
  token: address(2),
  requester: address(3),
  assignee: address(4),
  amount: 2_000_000n,
  terms: hash(5),
  digest: hash(6),
  tx: hash(7),
}
const { board, token, requester, assignee, terms, digest, amount, tx } = expected
const words = (...values: (Hex | number | bigint)[]) =>
  '0x' + values.map((v) => (typeof v === 'string' ? v.slice(2) : v.toString(16)).padStart(64, '0')).join('')

// Offline JSON-RPC responses. Keep the event topics, word order, and call data
// independent of the ABI under test. All reads must pin the finalized height.
function fixture(
  options: Partial<typeof expected> & {
    chain?: number
    state?: number
    received?: number
    now?: number
    mode?: number
    missing?: boolean
    reverted?: boolean
    pending?: boolean
    reorg?: boolean
    unstable?: boolean
    emitter?: Hex
    worker?: Hex
    duplicate?: boolean
    removed?: boolean
    eventAmount?: bigint
  } = {}
) {
  const job = { ...expected, ...options }
  const state = options.state ?? 3
  const blockHash = hash(8)
  const blockNumber = options.pending ? '0x11' : '0xf'
  const log = {
    address: options.emitter ?? board,
    blockHash,
    blockNumber,
    transactionHash: tx,
    removed: options.removed ?? false,
    topics: [
      '0x02b1bdd6896bce37a9fda418c119a55c57bcc2ab7f785af85fb47994d895ae3d',
      words(9),
      words(requester),
    ],
    data: words(terms, options.eventAmount ?? amount, assignee, 1),
  }
  const request = async ({ method, params }: { method: string; params: any[] }) => {
    switch (method) {
      case 'eth_chainId':
        return '0x' + (options.chain ?? 84532).toString(16)
      case 'eth_getBlockByNumber':
        if (params[0] === '0xf')
          return { number: '0xf', hash: options.reorg ? hash(9) : blockHash, timestamp: '0x1' }
        if (!['0x10', 'finalized'].includes(params[0])) throw new Error('wrong tag')
        return {
          number: '0x10',
          timestamp: '0x' + (options.now ?? 259300).toString(16),
          hash: options.unstable && params[0] === '0x10' ? hash(1) : hash(9),
        }
      case 'eth_getTransactionReceipt':
        return options.missing
          ? null
          : {
              blockHash,
              blockNumber,
              transactionHash: tx,
              from: requester,
              to: board,
              status: options.reverted ? '0x0' : '0x1',
              logs: options.duplicate ? [log, log] : [log],
            }
      case 'eth_call':
        if (params[1] !== '0x10' || params[0].to !== board) throw new Error('unverified call')
        if (params[0].data === '0xfc0c546a') return words(job.token)
        if (params[0].data !== '0x2329e48c' + words(9).slice(2)) throw new Error('wrong job')
        return words(
          job.requester,
          options.received ?? 0,
          state,
          options.worker ?? (state === 1 ? zeroAddress : assignee),
          job.amount,
          job.terms,
          state < 3 ? zeroHash : job.digest,
          job.assignee,
          options.mode ?? 1
        )
      default:
        throw new Error(method)
    }
  }
  return createPublicClient({ transport: custom({ request }, { retryCount: 0 }) })
}

describe('finalized JobBoard projection', () => {
  it('checks the asset even before funding and refuses another chain', async () => {
    const offer = { ...expected, tx: null }
    expect(await readEscrow(fixture(), offer)).toEqual({ status: 'unfunded' })
    expect(await readEscrow(fixture({ token: board }), offer)).toEqual({ status: 'mismatch' })
    await expect(readEscrow(fixture({ chain: 8453 }), offer)).rejects.toThrow('WRONG_CHAIN')
  })
  it.each([
    { duplicate: true },
    { removed: true },
    { eventAmount: 2n },
    { amount: 2n },
    { assignee: requester },
    { terms: digest },
    { token: requester },
    { digest: terms },
    { mode: 0 },
    { worker: requester },
    { emitter: token },
    { requester: assignee },
  ])('rejects a mismatched log or job %#', async (change) => {
    expect(await readEscrow(fixture(change), expected)).toEqual({ status: 'mismatch' })
  })
  it('waits for finalized receipts and fails closed on a fork', async () => {
    for (const options of [{ pending: true }, { missing: true }])
      expect(await readEscrow(fixture(options), expected)).toEqual({ status: 'pending' })
    expect(await readEscrow(fixture({ reverted: true }), expected)).toEqual({ status: 'reverted' })
    for (const options of [{ unstable: true }, { reorg: true }])
      await expect(readEscrow(fixture(options), expected)).rejects.toThrow('UNSTABLE_FINALITY')
  })
  it('separates claim, delivery, receipt and the exact 72-hour boundary', async () => {
    const read = (state: number, received = 0, now = 259300) =>
      readEscrow(fixture({ state, received, now }), expected)
    expect(await read(1)).toEqual({ status: 'funded', claimed: false, jobId: '9' })
    expect(await read(2)).toEqual({ status: 'funded', claimed: true, jobId: '9' })
    expect(await read(5)).toEqual({ status: 'funded', claimed: true, jobId: '9' })
    expect(await read(7, 0)).toEqual({ status: 'mismatch' })
    expect(await read(7, 100, 259299)).toEqual({ status: 'mismatch' })
    expect(await read(3)).toMatchObject({ status: 'delivered', received: false, due: false })
    expect(await read(3, 100, 259299)).toMatchObject({ received: true, due: false })
    expect(await read(3, 100)).toMatchObject({
      received: true,
      due: true,
      reviewEndsAt: '1970-01-04T00:01:40.000Z',
    })
    expect(await read(4)).toEqual({ status: 'paid', jobId: '9' })
    expect(await read(6)).toEqual({ status: 'refunded', jobId: '9' })
    expect(await read(7, 100)).toEqual({ status: 'paid', jobId: '9', unreviewed: true })
  })
})
