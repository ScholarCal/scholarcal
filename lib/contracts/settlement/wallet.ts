import {
  createPublicClient, custom, encodeFunctionData, isAddressEqual, isHash, numberToHex,
  zeroAddress, zeroHash, type Address, type Hex,
} from 'viem'
import { baseSepolia } from 'viem/chains'
import { connectEvm } from '../../../src/components/crypto/evm'
import { erc20Abi, jobBoardAbi as abi } from './abi'

export type EscrowAction = 'fund' | 'deliver' | 'receipt' | 'release' | 'dispute' | 'autoRelease'
export type EscrowInput = {
  board: Address
  token: Address
  requester: Address
  assignee: Address
  account: Address
  terms: Hex
  amount: string
  digest: Hex | null
  jobId?: string
  claimed?: boolean
  received?: boolean
}

// Encode the complete sequence before prompting, including the directed overload.
function transactions(action: EscrowAction, input: EscrowInput): { to: Address; data: Hex }[] {
  const { board, token, requester, assignee, account, terms, digest } = input
  const sender = isAddressEqual(account, requester)
  const recipient = isAddressEqual(account, assignee)
  if (!(action === 'deliver' ? recipient : action === 'autoRelease' ? sender || recipient : sender))
    throw Error('This action needs the other owner’s wallet.')
  const call = (data: Hex) => ({ to: board, data })
  if (action === 'fund') {
    const amount = BigInt(input.amount)
    if (amount <= 0n || terms === zeroHash || assignee === zeroAddress || isAddressEqual(assignee, requester))
      throw Error('Invalid testnet reward.')
    return [
      { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [board, amount] }) },
      call(encodeFunctionData({ abi, functionName: 'request', args: [terms, amount, assignee] })),
    ]
  }
  if (!input.jobId || BigInt(input.jobId) <= 0n) throw Error('Missing escrow job.')
  const id = BigInt(input.jobId)
  if (action === 'autoRelease') return [call(encodeFunctionData({ abi, functionName: 'autoRelease', args: [id] }))]
  if (!digest || digest === zeroHash) throw Error('Missing delivery report.')
  const review = (functionName: 'receipt' | 'approve' | 'dispute' | 'deliver') =>
    call(encodeFunctionData({ abi, functionName, args: [id, digest] }))
  if (action === 'deliver') {
    const deliver = review('deliver')
    return input.claimed ? [deliver] : [call(encodeFunctionData({ abi, functionName: 'claim', args: [id] })), deliver]
  }
  if (action === 'release') return input.received ? [review('approve')] : [review('receipt'), review('approve')]
  if (action === 'receipt' || action === 'dispute') return [review(action)]
  throw Error('Unknown escrow action.')
}

export async function executeEscrow(
  action: EscrowAction, input: EscrowInput, onSubmitted: (hash: Hex) => Promise<void>
) {
  const calls = transactions(action, input)
  const chainId = numberToHex(baseSepolia.id)
  const wallet = await connectEvm(chainId, baseSepolia.rpcUrls.default.http[0])
  const { provider } = wallet
  try {
    if (wallet.chainId !== baseSepolia.id)
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
    const client = createPublicClient({ transport: custom(provider, { retryCount: 0 }) })
    for (const [i, call] of calls.entries()) {
      // Account or network can change while an earlier approval is mining.
      const accounts = await provider.request({ method: 'eth_accounts' }) as Address[]
      if (!accounts[0] || !isAddressEqual(accounts[0], input.account))
        throw Error('Select your linked Ethereum wallet.')
      if ((await client.getChainId()) !== baseSepolia.id) throw Error('Switch to Base Sepolia.')
      const hash = await provider.request({
        method: 'eth_sendTransaction',
        params: [{ from: input.account, chainId, ...call }],
      })
      if (typeof hash !== 'string' || !isHash(hash)) throw Error('Missing transaction hash.')
      if (i === calls.length - 1) await onSubmitted(hash)
      // Only the server's finalized reader can mark this escrow paid.
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 })
      if (receipt.transactionHash !== hash || receipt.status !== 'success')
        throw Error('Transaction reverted or replaced. Refresh escrow status.')
    }
  } finally {
    await wallet.done()
  }
}
