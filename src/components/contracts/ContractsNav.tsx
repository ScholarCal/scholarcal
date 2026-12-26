'use client'

import React, { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, Box, FileSignature, Globe, UserCheck } from 'lucide-react'
import type { ContractAction } from '../../../lib/contracts/notificationActions'

export type ContractRow = {
  id: string
  revision: number
  state: string
  waiting: boolean
  task: string
  peer: string
  sent: boolean
}
export type ContractView = { id?: string; panel?: 'website' | 'print' | 'permissions'; action?: ContractAction }
export type ContractNav = {
  contracts: ContractRow[]
  status: 'loading' | 'ready' | 'failed'
  open: (view?: ContractView) => void
}

/** The inbox owns the data and dialog. The sidebar only reads this and asks it to open. */
export const ContractNavContext = createContext<{
  nav: ContractNav | null
  setNav: (nav: ContractNav | null) => void
}>({ nav: null, setNav: () => {} })

export function ContractNavProvider({ children }: { children: ReactNode }) {
  const [nav, setNav] = useState<ContractNav | null>(null)
  const value = useMemo(() => ({ nav, setNav }), [nav])
  return <ContractNavContext.Provider value={value}>{children}</ContractNavContext.Provider>
}

export const waitingFirst = (rows: ContractRow[]) => [
  ...rows.filter((c) => c.waiting),
  ...rows.filter((c) => !c.waiting),
]
const SHOWN = 5
const action =
  'flex items-center gap-2 w-full rounded px-1.5 py-1 text-left text-xs hover:bg-muted/40 transition-colors'

export function ContractsNav() {
  const { nav } = useContext(ContractNavContext)
  const [open, setOpen] = useState(true)
  if (!nav) return null
  const waiting = nav.contracts.filter((c) => c.waiting).length
  return (
    <div className="border rounded-md p-2 flex flex-col gap-2 shrink-0" data-tour="contracts">
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center justify-between w-full text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="flex items-center gap-1.5">
          <FileSignature className="h-3.5 w-3.5" />
          Contracts
          {waiting > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] normal-case text-primary-foreground">
              {waiting} waiting
            </span>
          )}
        </span>
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="space-y-1">
          <button type="button" className={action} onClick={() => nav.open({ panel: 'website' })}>
            <Globe className="h-3.5 w-3.5 shrink-0" />
            Ask for a website
            <span className="ml-auto text-[10px] text-muted-foreground">Prototype</span>
          </button>
          <button type="button" className={action} onClick={() => nav.open({ panel: 'print' })}>
            <Box className="h-3.5 w-3.5 shrink-0" />
            Ask for a 3D print
            <span className="ml-auto text-[10px] text-muted-foreground">Prototype</span>
          </button>
          <button type="button" className={action} onClick={() => nav.open({ panel: 'permissions' })}>
            <UserCheck className="h-3.5 w-3.5 shrink-0" />
            Contact permissions
          </button>
          {nav.status === 'loading' && <p className="text-xs text-muted-foreground">Loading contracts...</p>}
          {nav.status === 'failed' && (
            <p className="text-xs text-muted-foreground">Could not refresh contracts.</p>
          )}
          {nav.status === 'ready' && !nav.contracts.length && (
            <p className="text-xs text-muted-foreground">No contracts yet.</p>
          )}
          {waitingFirst(nav.contracts)
            .slice(0, SHOWN)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                className="block w-full rounded border p-2 text-left hover:bg-muted/40 transition-colors"
                onClick={() => nav.open({ id: c.id })}
              >
                <span className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                  <span className="truncate">
                    {c.sent ? 'To' : 'From'} {c.peer}
                  </span>
                  <span className="shrink-0">{c.waiting ? 'Review' : c.state.replaceAll('_', ' ')}</span>
                </span>
                <span className="block truncate text-xs">{c.task}</span>
              </button>
            ))}
          <button type="button" className={action} onClick={() => nav.open()}>
            All contracts{nav.contracts.length > SHOWN ? ` (${nav.contracts.length})` : ''}
          </button>
        </div>
      )}
    </div>
  )
}
