import {
  isAddressEqual,
  parseEventLogs,
  TransactionReceiptNotFoundError,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { jobBoardAbi } from './abi'

type Expected = {
  board: Address
  token: Address
  requester: Address
  assignee: Address
  amount: bigint
  terms: Hex
  digest: Hex | null
  tx: Hex | null
}

export type EscrowStatus = {
  status: 'unfunded' | 'pending' | 'funded' | 'delivered' | 'paid' | 'refunded' | 'mismatch' | 'reverted'
  jobId?: string
  claimed?: boolean
  received?: boolean
  reviewEndsAt?: string
  due?: boolean
  unreviewed?: boolean
}

const mismatch = { status: 'mismatch' } as const
const reviewSeconds = 72n * 3600n
const states = [
  'Missing',
  'Open',
  'Claimed',
  'Delivered',
  'Approved',
  'ChangesRequested',
  'Disputed',
  'AutoReleased',
]

function matches(
  job: Pick<Expected, 'requester' | 'assignee' | 'amount' | 'terms'> & { tokenMode: boolean },
  expected: Expected
) {
  return (
    job.tokenMode &&
    job.amount === expected.amount &&
    job.terms === expected.terms &&
    isAddressEqual(job.requester, expected.requester) &&
    isAddressEqual(job.assignee, expected.assignee)
  )
}

// The funding hash only locates a log. Never infer a job from a client-supplied ID,
// the current job count, an unfinalized receipt, or a prior successful read.
export async function readEscrow(client: PublicClient, expected: Expected): Promise<EscrowStatus> {
  const chain = await client.getChainId()
  if (chain !== 84532 && !(process.env.NODE_ENV === 'test' && chain === 31337)) throw new Error('WRONG_CHAIN')

  const finalized = await client.getBlock({ blockTag: 'finalized' })
  const { number, hash, timestamp } = finalized
  if (number == null || !hash || timestamp == null) throw new Error('UNSTABLE_FINALITY')
  const board = { address: expected.board, abi: jobBoardAbi, blockNumber: number }
  const token = await client.readContract({ ...board, functionName: 'token' })
  if (!isAddressEqual(token, expected.token)) return mismatch
  const projection = await project()
  // Both eth_call reads were pinned to the same height. Reject a provider that
  // changed its canonical hash at that height while resolving the receipt.
  if ((await client.getBlock({ blockNumber: number })).hash !== hash) throw new Error('UNSTABLE_FINALITY')
  return projection

  async function project(): Promise<EscrowStatus> {
    if (!expected.tx) return { status: 'unfunded' }
    const receipt = await client.getTransactionReceipt({ hash: expected.tx }).catch((error) => {
      if (error instanceof TransactionReceiptNotFoundError) return null
      throw error
    })
    if (!receipt || receipt.blockNumber > number) return { status: 'pending' }
    const canonical = await client.getBlock({ blockNumber: receipt.blockNumber })
    if (canonical.number !== receipt.blockNumber || !canonical.hash || canonical.hash !== receipt.blockHash)
      throw new Error('UNSTABLE_FINALITY')
    if (
      receipt.transactionHash !== expected.tx ||
      !receipt.to ||
      !isAddressEqual(receipt.to, expected.board) ||
      !isAddressEqual(receipt.from, expected.requester)
    )
      return mismatch
    if (receipt.status === 'reverted') return { status: 'reverted' }
    if (receipt.status !== 'success') return mismatch

    const events = parseEventLogs({
      abi: jobBoardAbi,
      eventName: 'Requested',
      logs: receipt.logs.filter((log) => isAddressEqual(log.address, expected.board)),
      strict: true,
    })
    const event = events[0]
    if (
      events.length !== 1 ||
      event.removed ||
      event.transactionHash !== expected.tx ||
      event.blockHash !== receipt.blockHash ||
      event.blockNumber !== receipt.blockNumber ||
      event.args.id === 0n ||
      !matches(event.args, expected)
    )
      return mismatch

    const job = await client.readContract({ ...board, functionName: 'job', args: [event.args.id] })
    if (!matches(job, expected)) return mismatch
    const jobId = String(event.args.id)
    const state = states[job.state]
    const claimed = state !== 'Open'
    if (!isAddressEqual(job.worker, claimed ? expected.assignee : zeroAddress)) return mismatch
    if (state === 'Open' || state === 'Claimed' || state === 'ChangesRequested') {
      // requestChanges retains the prior report until the worker delivers again.
      if (job.receivedAt !== 0n || (state !== 'ChangesRequested' && job.delivery !== zeroHash))
        return mismatch
      return { status: 'funded', jobId, claimed }
    }
    if (job.delivery === zeroHash || job.delivery !== expected.digest || job.receivedAt > timestamp)
      return mismatch
    const received = job.receivedAt !== 0n
    const due = received && timestamp >= job.receivedAt + reviewSeconds
    if (state === 'Delivered')
      return {
        status: 'delivered',
        jobId,
        received,
        due,
        reviewEndsAt: received
          ? new Date(Number(job.receivedAt + reviewSeconds) * 1000).toISOString()
          : undefined,
      }
    if (state === 'Approved') return { status: 'paid', jobId }
    if (state === 'AutoReleased' && due) return { status: 'paid', jobId, unreviewed: true }
    if (state === 'Disputed') return { status: 'refunded', jobId }
    return mismatch
  }
}
