'use client'

import React, { useContext } from 'react'
import { ContractNavContext } from './ContractsNav'
import { contractActions, validContractId, type ContractNoticeProps } from '../../../lib/contracts/notificationActions'

export function ContractNotificationActions({ payload, onOpen }: ContractNoticeProps) {
  const { nav } = useContext(ContractNavContext)
  const id = payload?.contract_id
  if (payload?.kind !== 'task_contract' || !validContractId(id)) return null
  return (
    <div className="mt-2 flex flex-wrap gap-2 text-xs">
      {contractActions.map(({ action, label }) => (
        <button
          key={action}
          type="button"
          className="rounded-md border p-2 hover:bg-muted"
          disabled={!nav}
          onClick={() => {
            if (!nav) return
            onOpen()
            nav.open({ id, action })
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
