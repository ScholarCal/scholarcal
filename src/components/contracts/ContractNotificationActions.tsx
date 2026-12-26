'use client'

import React, { useContext } from 'react'
import { ContractNavContext } from './ContractsNav'
import type { ContractAction } from './ContractDetail'

export type ContractNoticeProps = { payload?: Record<string, unknown> | null; onOpen: () => void }

export function ContractNotificationActions({ payload, onOpen }: ContractNoticeProps) {
  const { nav } = useContext(ContractNavContext)
  const id = payload?.contract_id
  if (payload?.kind !== 'task_contract' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return null
  function review(action: ContractAction) {
    if (!nav || typeof id !== 'string') return
    onOpen()
    nav.open({ id, action })
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2 text-xs">
      {(['accept', 'decline', 'modify'] as const).map(action => (
        <button key={action} type="button" className="rounded-md border p-2" disabled={!nav} onClick={() => review(action)}>
          {action[0].toUpperCase() + action.slice(1)}
        </button>
      ))}
    </div>
  )
}
