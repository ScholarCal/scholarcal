import type { EscrowStatus } from './reader'
import type { EscrowAction, EscrowInput } from './wallet'

export type EscrowView = Omit<EscrowStatus, 'status'> & {
  status: EscrowStatus['status'] | 'wallets_required'
  actions: EscrowAction[]
  input?: EscrowInput
  fundingTx?: string
  reservation?: string
}
