import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeFunctionData, type Address, type Hex } from 'viem'
import { erc20Abi, jobBoardAbi } from './abi'
import { executeEscrow } from './wallet'

const address = (n: number): Address => `0x${String(n).repeat(40)}`
const digest = (n: number): Hex => `0x${String(n).repeat(64)}`
const input = {
  account: address(1), requester: address(1), assignee: address(2), board: address(3),
  token: address(4), amount: '2000000', terms: digest(1), digest: digest(2), jobId: '7',
}

function wallet(chain = '0x14a34', revert = false) {
  const calls: { to: Address; data: Hex; chainId: string }[] = []
  const request = async ({ method, params }: { method: string; params: any[] }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [input.account]
    if (method === 'eth_chainId') return chain
    if (method === 'wallet_switchEthereumChain') return null
    if (method === 'eth_sendTransaction') return digest(calls.push(params[0]))
    if (method === 'eth_blockNumber') return '0x1'
    if (method === 'eth_getTransactionReceipt')
      return { transactionHash: params[0], blockNumber: '0x1', status: revert ? '0x0' : '0x1', logs: [] }
    throw Error(method)
  }
  vi.stubGlobal('window', { ethereum: { request } })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

describe('TCT-028 and TCT-029 browser escrow', () => {
  it('approves exactly the signed amount then requests a directed job', async () => {
    const calls = wallet()
    const sent = vi.fn(async () => {})
    await executeEscrow('fund', input, sent)
    expect(sent).toHaveBeenCalledExactlyOnceWith(digest(2))
    expect(calls.map(c => c.to)).toEqual([input.token, input.board])
    expect(decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args).toEqual([input.board, 2000000n])
    expect(decodeFunctionData({ abi: jobBoardAbi, data: calls[1].data }).args)
      .toEqual([input.terms, 2000000n, input.assignee])
  })
  it('refuses a wallet that ignored the network switch', async () => {
    const calls = wallet('0x1')
    await expect(executeEscrow('fund', input, vi.fn())).rejects.toThrow('Base Sepolia')
    expect(calls).toHaveLength(0)
  })
  it('stops when the approval reverts', async () => {
    const calls = wallet(undefined, true)
    await expect(executeEscrow('fund', input, vi.fn())).rejects.toThrow('reverted')
    expect(calls).toHaveLength(1)
  })
  it('records receipt before releasing the same report', async () => {
    const calls = wallet()
    await executeEscrow('release', input, vi.fn())
    expect(calls.map(c => decodeFunctionData({ abi: jobBoardAbi, data: c.data }))).toEqual([
      { functionName: 'receipt', args: [7n, input.digest] },
      { functionName: 'approve', args: [7n, input.digest] },
    ])
  })
})
