// Keep the labels and native identifiers independent so changing button copy
// cannot change which action the iPhone sends.
export const contractActions = [
  { action: 'accept', label: 'Accept', identifier: 'CONTRACT_ACCEPT' },
  { action: 'decline', label: 'Decline', identifier: 'CONTRACT_DECLINE' },
  { action: 'modify', label: 'Modify', identifier: 'CONTRACT_MODIFY' },
] as const

export type ContractAction = (typeof contractActions)[number]['action']
export type ContractNoticeProps = { payload?: Record<string, unknown> | null; onOpen: () => void }

export function validContractId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)
}
