'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * A space in the top app bar that the current page can fill.
 *
 * The navbar belongs to the app shell and knows nothing about calendars; the
 * dashboard owns its controls and state. A portal target joins the two without
 * lifting calendar state into the shell, and any other page can use the same
 * slot later without the navbar changing.
 */
type SlotContext = {
  target: HTMLElement | null
  setTarget: (element: HTMLElement | null) => void
}

const NavbarSlotContext = createContext<SlotContext>({ target: null, setTarget: () => {} })

export function NavbarSlotProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  return <NavbarSlotContext.Provider value={{ target, setTarget }}>{children}</NavbarSlotContext.Provider>
}

/** Rendered by the navbar where page controls should appear. */
export function NavbarSlotTarget({ className }: { className?: string }) {
  const { setTarget } = useContext(NavbarSlotContext)
  return <div ref={setTarget} className={className} />
}

/** Rendered by a page: its children appear in the navbar slot. */
export function NavbarPortal({ children }: { children: ReactNode }) {
  const { target } = useContext(NavbarSlotContext)
  return target ? createPortal(children, target) : null
}

/** True once a navbar slot exists, so a page can fall back to inline controls without one. */
export function useHasNavbarSlot(): boolean {
  return useContext(NavbarSlotContext).target !== null
}
