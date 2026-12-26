import React from 'react'
import { contractActions, validContractId, type ContractNoticeProps } from '../../../lib/contracts/notificationActions'
import { contractTap, holdContract } from '../lib/contracts'

export function ContractNotificationActions({ payload, onOpen }: ContractNoticeProps) {
  if (payload?.kind !== 'task_contract' || !validContractId(payload.contract_id)) return null
  return (
    <div className="invitation-actions">
      {contractActions.map(({ action, label, identifier }) => (
        <button
          key={action}
          type="button"
          className={action === 'accept' ? 'button compact primary' : 'button compact secondary'}
          onClick={() => {
            const tap = contractTap(identifier, payload)
            if (!tap) return
            onOpen()
            holdContract(tap)
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
