import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeFunctionData, type Address, type Hex } from 'viem'
import { erc20Abi, jobBoardAbi } from './abi'
import { executeEscrow } from './wallet'

const address = (n: number): Address => `0x${String(n).repeat(40)}`
const digest = (n: number): Hex => `0x${String(n).repeat(64)}`
const input = {
  account: address(1),
  requester: address(1),
  assignee: address(2),
  board: address(3),
  token: address(4),
  amount: '2000000',
  terms: digest(1),
  digest: digest(2),
  jobId: '7',
}

function wallet(account = input.account) {
  const calls: { to: Address; data: Hex; chainId: string; from: Address }[] = []
  const state = {
    account,
    chain: '0x14a34',
    revert: false,
    calls,
    broadcast: vi.fn(async () => digest(calls.length)),
  }
  const request = async ({ method, params }: { method: string; params: any[] }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [state.account]
    if (method === 'eth_chainId') return state.chain
    if (method === 'wallet_switchEthereumChain') return null
    if (method === 'eth_sendTransaction') {
      calls.push(params[0])
      return state.broadcast()
    }
    if (method === 'eth_blockNumber') return '0x1'
    if (method === 'eth_getTransactionReceipt')
      return {
        transactionHash: params[0],
        blockNumber: '0x1',
        status: state.revert ? '0x0' : '0x1',
        logs: [],
      }
    throw Error(method)
  }
  vi.stubGlobal('window', { ethereum: { request } })
  return state
}
afterEach(() => vi.unstubAllGlobals())

describe('TCT-028 and TCT-029 browser escrow', () => {
  it('approves exactly the signed amount then requests a directed job', async () => {
    const { calls } = wallet()
    const sent = vi.fn(async () => {})
    const beforeSend = vi.fn(async (final: boolean) => {
      expect(calls).toHaveLength(final ? 1 : 0)
    })
    await executeEscrow('fund', input, sent, beforeSend)
    expect(beforeSend.mock.calls).toEqual([[false], [true]])
    expect(sent).toHaveBeenCalledExactlyOnceWith(digest(2))
    expect(calls.every((c) => c.from === input.account && c.chainId === '0x14a34')).toBe(true)
    expect(calls.map((c) => c.to)).toEqual([input.token, input.board])
    expect(decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args).toEqual([input.board, 2000000n])
    expect(decodeFunctionData({ abi: jobBoardAbi, data: calls[1].data }).args).toEqual([
      input.terms,
      2000000n,
      input.assignee,
    ])
  })
  it('refuses a wallet that ignored the network switch', async () => {
    const state = wallet()
    state.chain = '0x1'
    await expect(executeEscrow('fund', input, vi.fn())).rejects.toThrow('Base Sepolia')
    expect(state.calls).toHaveLength(0)
  })
  it('stops when the approval reverts', async () => {
    const state = wallet()
    state.revert = true
    await expect(executeEscrow('fund', input, vi.fn())).rejects.toThrow('reverted')
    expect(state.calls).toHaveLength(1)
  })
  it.each(['account', 'chain'])('rechecks the %s after reserving, before broadcasting', async (field) => {
    const state = wallet()
    const rejected = vi.fn()
    const reserve = async (final: boolean) => {
      if (!final) return
      if (field === 'account') state.account = input.assignee
      else state.chain = '0x1'
    }
    await expect(executeEscrow('fund', input, vi.fn(), reserve, rejected)).rejects.toThrow(
      field === 'account' ? 'linked Ethereum wallet' : 'Base Sepolia'
    )
    expect(state.calls).toHaveLength(1)
    expect(rejected).toHaveBeenCalledOnce()
  })
  it('never cancels another tab’s reservation when the reserve attempt fails', async () => {
    const { calls } = wallet()
    const rejected = vi.fn()
    const reserve = async (final: boolean) => {
      if (final) throw Error('Already reserved')
    }
    await expect(executeEscrow('fund', input, vi.fn(), reserve, rejected)).rejects.toThrow('Already reserved')
    expect(calls).toHaveLength(1)
    expect(rejected).not.toHaveBeenCalled()
  })
  it.each([
    { code: 4001, final: true, undo: 1 },
    { code: 4001, final: false, undo: 0 },
    { code: -32000, final: true, undo: 0 },
  ])('only undoes a reserved request for explicit wallet rejection %j', async ({ code, final, undo }) => {
    const { broadcast } = wallet()
    const rejected = vi.fn()
    const sent = vi.fn()
    if (final) broadcast.mockResolvedValueOnce(digest(1))
    broadcast.mockRejectedValueOnce({ code })
    await expect(executeEscrow('fund', input, sent, vi.fn(), rejected)).rejects.toEqual({ code })
    expect(rejected).toHaveBeenCalledTimes(undo)
    expect(sent).not.toHaveBeenCalled()
  })
  it('retains the reservation if saving a submitted hash fails', async () => {
    wallet()
    const rejected = vi.fn()
    const submitted = vi.fn().mockRejectedValue({ code: 4001 })
    await expect(executeEscrow('fund', input, submitted, vi.fn(), rejected)).rejects.toEqual({ code: 4001 })
    expect(submitted).toHaveBeenCalledExactlyOnceWith(digest(2))
    expect(rejected).not.toHaveBeenCalled()
  })
  it.each([false, true])('claims only if needed before delivering (claimed=%s)', async (claimed) => {
    const account = input.assignee
    const { calls } = wallet(account)
    const check = vi.fn()
    await executeEscrow('deliver', { ...input, account, claimed }, vi.fn(), check)
    expect(check.mock.calls).toEqual(claimed ? [[true]] : [[false], [true]])
    expect(calls.map((c) => decodeFunctionData({ abi: jobBoardAbi, data: c.data }))).toEqual([
      ...(claimed ? [] : [{ functionName: 'claim', args: [7n] }]),
      { functionName: 'deliver', args: [7n, input.digest] },
    ])
  })
  it('lets the sender dispute the exact digest and either owner trigger auto-release', async () => {
    const { calls } = wallet()
    await executeEscrow('dispute', input, vi.fn())
    expect(decodeFunctionData({ abi: jobBoardAbi, data: calls[0].data })).toEqual({
      functionName: 'dispute',
      args: [7n, input.digest],
    })
    await expect(executeEscrow('dispute', { ...input, account: input.assignee }, vi.fn())).rejects.toThrow(
      'other owner'
    )
    for (const account of [input.requester, input.assignee]) {
      const state = wallet(account)
      await executeEscrow('autoRelease', { ...input, account }, vi.fn())
      expect(decodeFunctionData({ abi: jobBoardAbi, data: state.calls[0].data })).toEqual({
        functionName: 'autoRelease',
        args: [7n],
      })
    }
  })
  it('records receipt before releasing the same report', async () => {
    const { calls } = wallet()
    await executeEscrow('release', input, vi.fn())
    expect(calls.map((c) => decodeFunctionData({ abi: jobBoardAbi, data: c.data }))).toEqual([
      { functionName: 'receipt', args: [7n, input.digest] },
      { functionName: 'approve', args: [7n, input.digest] },
    ])
  })
})
