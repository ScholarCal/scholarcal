import type { Address } from 'viem'
import type { Reward, TestnetOffers } from './reward'

// Server only. No chain selection or default RPC, including when the allowlist is empty.
export function address(value?: string): value is Address {
  return !!value && /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value)
}

export function config(...owners: string[]) {
  if (process.env.CONTRACTS_TESTNET_SETTLEMENT !== 'true') return null
  const users = new Set(
    process.env.CONTRACTS_TESTNET_USER_IDS?.split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  )
  if (!owners.length || !owners.every((id) => users.has(id))) return null
  const rpc = process.env.BASE_SEPOLIA_RPC_URL
  const board = process.env.JOBBOARD_ADDRESS?.toLowerCase()
  const token = process.env.ESCROW_TOKEN_ADDRESS?.toLowerCase()
  if (
    !rpc ||
    !URL.canParse(rpc) ||
    new URL(rpc).protocol !== 'https:' ||
    !address(board) ||
    !address(token) ||
    board === token
  )
    return null
  return { rpc, board, token, users }
}

export function offers(user: string, pairs: { peer_id: string }[]): TestnetOffers | undefined {
  const cfg = config(user)
  if (!cfg) return
  const peers = pairs.map((p) => p.peer_id).filter((id) => cfg.users.has(id))
  return peers.length ? { peers, token: cfg.token, board: cfg.board } : undefined
}

export function rewardMatches(reward: Reward, request: string, cfg: ReturnType<typeof config>) {
  return (
    !!cfg &&
    reward.chain_id === 84532 &&
    reward.board === cfg.board &&
    reward.token === cfg.token &&
    reward.request_id === request
  )
}
