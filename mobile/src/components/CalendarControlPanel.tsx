import { useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

const storageKey = 'scholarcal.calendar.controls.collapsed'

export function CalendarControlPanel({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'true' } catch { return false }
  })
  const startX = useRef<number | null>(null)
  const swiped = useRef(false)
  const change = (value: boolean) => {
    setCollapsed(value)
    try { localStorage.setItem(storageKey, String(value)) } catch { /* Storage is optional. */ }
  }

  return <div className="calendar-fabs" data-collapsed={collapsed}
    onTouchStart={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
    <button type="button" className="calendar-controls-handle"
      aria-label={collapsed ? 'Expand calendar controls' : 'Collapse calendar controls'}
      aria-expanded={!collapsed} aria-controls="calendar-controls"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        startX.current = event.clientX
        swiped.current = false
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerCancel={() => { startX.current = null }}
      onPointerUp={event => {
        if (!event.isPrimary || startX.current === null) return
        const distance = event.clientX - startX.current
        startX.current = null
        if (Math.abs(distance) < 16) return
        swiped.current = true
        change(distance > 0)
      }}
      onClick={event => {
        if (!swiped.current || event.detail === 0) change(!collapsed)
        swiped.current = false
      }}>
      {collapsed ? <ChevronLeft /> : <ChevronRight />}
    </button>
    <div id="calendar-controls" className="calendar-controls-stack" inert={collapsed} aria-hidden={collapsed}>
      {children}
    </div>
  </div>
}
