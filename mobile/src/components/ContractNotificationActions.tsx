import React from 'react'
import type { ContractNoticeProps } from '../../../src/components/contracts/ContractNotificationActions'
import { contractTap, holdContract } from '../lib/contracts'

export function ContractNotificationActions({ payload, onOpen }: ContractNoticeProps) {
  if (payload?.kind !== 'task_contract' || !contractTap('tap', payload)) return null
  return (
    <div className="invitation-actions">
      {(['Accept', 'Decline', 'Modify'] as const).map(label => (
        <button key={label} type="button" onClick={() => {
          const tap = contractTap('CONTRACT_' + label.toUpperCase(), payload)
          if (tap) {
            onOpen()
            holdContract(tap)
          }
        }}>{label}</button>
      ))}
    </div>
  )
}
