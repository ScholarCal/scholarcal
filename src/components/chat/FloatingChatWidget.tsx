'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { MessageCircle, X, GripVertical } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { AIChat } from './AIChat'
import { subscribeToNavigationOpen } from '@/lib/layout/navigationEvents'

// ── Storage keys ─────────────────────────────────────────────────────────────

// Versioned keys — bump suffix to invalidate stale positions
const STORAGE_KEY = 'scholarcal.chat.open.v3'
const BTN_POS_KEY = 'scholarcal.chat.btnPos.v3'
const PANEL_POS_KEY = 'scholarcal.chat.panelPos.v3'
const SIZE_STORAGE_KEY = 'scholarcal.chat.size.v3'

// ── Types ────────────────────────────────────────────────────────────────────

type Position = { x: number; y: number }
type Size = { w: number; h: number }

// ── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_WIDTH = 340
const DEFAULT_HEIGHT = 420
const MIN_WIDTH = 300
const MIN_HEIGHT = 300
const MAX_WIDTH = 700
const MAX_HEIGHT = 800
const BUTTON_SIZE = 56
const MARGIN = 16

// ── Helpers ──────────────────────────────────────────────────────────────────

function loadJSON<T>(key: string): T | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

function isValidPos(p: unknown): p is Position {
  return !!p && typeof (p as Position).x === 'number' && typeof (p as Position).y === 'number'
}

function clamp(pos: Position, w: number, h: number): Position {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    x: Math.max(0, Math.min(pos.x, vw - Math.min(w, vw))),
    y: Math.max(0, Math.min(pos.y, vh - Math.min(h, vh))),
  }
}

function clampSize(s: Size): Size {
  return {
    w: Math.max(MIN_WIDTH, Math.min(s.w, MAX_WIDTH, window.innerWidth)),
    h: Math.max(MIN_HEIGHT, Math.min(s.h, MAX_HEIGHT, window.innerHeight)),
  }
}

const NAVBAR_HEIGHT = 64

/** Default button: bottom-right corner */
function defaultBtnPos(): Position {
  if (typeof window === 'undefined') return { x: 0, y: 0 }
  return {
    x: window.innerWidth - BUTTON_SIZE - MARGIN,
    y: window.innerHeight - BUTTON_SIZE - MARGIN,
  }
}

/** Default panel position: centered over the main app surface. */
function defaultPanelPos(panelSize: Size): Position {
  if (typeof window === 'undefined') return { x: 0, y: 0 }
  return clamp({
    x: Math.round((window.innerWidth - panelSize.w) / 2),
    y: Math.max(NAVBAR_HEIGHT + 16, Math.round((window.innerHeight - panelSize.h) / 2)),
  }, panelSize.w, panelSize.h)
}

// ── Component ────────────────────────────────────────────────────────────────

export function FloatingChatWidget() {
  const [isOpen, setIsOpen] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [btnPos, setBtnPos] = useState<Position | null>(null)
  const [panelPos, setPanelPos] = useState<Position | null>(null)
  const [size, setSize] = useState<Size>({ w: DEFAULT_WIDTH, h: DEFAULT_HEIGHT })
  const pathname = usePathname()

  // Drag refs
  const draggingRef = useRef(false)
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; posX: number; posY: number } | null>(null)
  const didDragRef = useRef(false)

  // Resize refs
  const resizingRef = useRef(false)
  const resizeEdgeRef = useRef('')
  const resizeStartRef = useRef<{ mouseX: number; mouseY: number; posX: number; posY: number; w: number; h: number } | null>(null)

  // ── Hydrate ────────────────────────────────────────────────────────────────

  useEffect(() => {
    setIsOpen(localStorage.getItem(STORAGE_KEY) === '1')
    const savedBtn = loadJSON<Position>(BTN_POS_KEY)
    if (isValidPos(savedBtn)) setBtnPos(savedBtn)
    const savedPanel = loadJSON<Position>(PANEL_POS_KEY)
    if (isValidPos(savedPanel)) setPanelPos(savedPanel)
    const savedSize = loadJSON<Size>(SIZE_STORAGE_KEY)
    if (savedSize && typeof savedSize.w === 'number' && typeof savedSize.h === 'number') {
      setSize(clampSize(savedSize))
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    const handler = () => setIsOpen(true)
    window.addEventListener('openFloatingChat', handler)
    return () => window.removeEventListener('openFloatingChat', handler)
  }, [])

  useEffect(() => subscribeToNavigationOpen(() => setIsOpen(false)), [])

  // ── Persist ────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!hydrated) return
    localStorage.setItem(STORAGE_KEY, isOpen ? '1' : '0')
  }, [isOpen, hydrated])

  useEffect(() => {
    if (!hydrated || !btnPos) return
    localStorage.setItem(BTN_POS_KEY, JSON.stringify(btnPos))
  }, [btnPos, hydrated])

  useEffect(() => {
    if (!hydrated || !panelPos) return
    localStorage.setItem(PANEL_POS_KEY, JSON.stringify(panelPos))
  }, [panelPos, hydrated])

  useEffect(() => {
    if (!hydrated) return
    localStorage.setItem(SIZE_STORAGE_KEY, JSON.stringify(size))
  }, [size, hydrated])

  // ── Callbacks ──────────────────────────────────────────────────────────────

  const handleEventConfirmed = useCallback(() => {
    window.dispatchEvent(new CustomEvent('calendarRefresh'))
  }, [])

  const handleOpen = useCallback(() => {
    if (didDragRef.current) return
    // Use saved panel position, or default to the centered assistant surface.
    if (!panelPos) setPanelPos(defaultPanelPos(size))
    setIsOpen(true)
  }, [panelPos, size])

  // ── Drag (move) ────────────────────────────────────────────────────────────

  const onDragStart = useCallback((setter: (pos: Position) => void, currentPos: Position, dims: { w: number; h: number }) =>
    (e: React.MouseEvent | React.TouchEvent) => {
      e.preventDefault()
      draggingRef.current = true
      didDragRef.current = false
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY
      dragStartRef.current = { mouseX: clientX, mouseY: clientY, posX: currentPos.x, posY: currentPos.y }

      const onMove = (ev: MouseEvent | TouchEvent) => {
        if (!draggingRef.current || !dragStartRef.current) return
        const cx = 'touches' in ev ? ev.touches[0].clientX : ev.clientX
        const cy = 'touches' in ev ? ev.touches[0].clientY : ev.clientY
        const dx = cx - dragStartRef.current.mouseX
        const dy = cy - dragStartRef.current.mouseY
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didDragRef.current = true
        setter(clamp({ x: dragStartRef.current.posX + dx, y: dragStartRef.current.posY + dy }, dims.w, dims.h))
      }

      const onEnd = () => {
        draggingRef.current = false
        dragStartRef.current = null
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onEnd)
        window.removeEventListener('touchmove', onMove)
        window.removeEventListener('touchend', onEnd)
      }

      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onEnd)
      window.addEventListener('touchmove', onMove, { passive: false })
      window.addEventListener('touchend', onEnd)
    }, [])

  // ── Resize ─────────────────────────────────────────────────────────────────

  const onResizeStart = useCallback((edge: string) => (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    e.stopPropagation()
    resizingRef.current = true
    resizeEdgeRef.current = edge
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY
    const pos = panelPos ?? defaultPanelPos(size)
    resizeStartRef.current = { mouseX: clientX, mouseY: clientY, posX: pos.x, posY: pos.y, w: size.w, h: size.h }
    document.body.style.userSelect = 'none'

    const onMove = (ev: MouseEvent | TouchEvent) => {
      if (!resizingRef.current || !resizeStartRef.current) return
      const cx = 'touches' in ev ? ev.touches[0].clientX : ev.clientX
      const cy = 'touches' in ev ? ev.touches[0].clientY : ev.clientY
      const dx = cx - resizeStartRef.current.mouseX
      const dy = cy - resizeStartRef.current.mouseY
      const edg = resizeEdgeRef.current

      let newW = resizeStartRef.current.w
      let newH = resizeStartRef.current.h
      let newX = resizeStartRef.current.posX
      let newY = resizeStartRef.current.posY

      if (edg.includes('r')) newW = resizeStartRef.current.w + dx
      if (edg.includes('l')) { newW = resizeStartRef.current.w - dx; newX = resizeStartRef.current.posX + dx }
      if (edg.includes('b')) newH = resizeStartRef.current.h + dy
      if (edg.includes('t')) { newH = resizeStartRef.current.h - dy; newY = resizeStartRef.current.posY + dy }

      const clamped = clampSize({ w: newW, h: newH })
      if (edg.includes('l') && clamped.w === MIN_WIDTH) newX = resizeStartRef.current.posX + resizeStartRef.current.w - MIN_WIDTH
      if (edg.includes('t') && clamped.h === MIN_HEIGHT) newY = resizeStartRef.current.posY + resizeStartRef.current.h - MIN_HEIGHT

      setSize(clamped)
      setPanelPos(clamp({ x: newX, y: newY }, clamped.w, clamped.h))
    }

    const onEnd = () => {
      resizingRef.current = false
      resizeStartRef.current = null
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onEnd)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onEnd)
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
  }, [panelPos, size])

  // ── Render ─────────────────────────────────────────────────────────────────

  if (!hydrated) return null
  if (pathname === '/dashboard') return null

  const currentBtnPos = btnPos ?? defaultBtnPos()
  const currentPanelPos = panelPos ?? defaultPanelPos(size)

  return (
    <>
      {/* Floating toggle button */}
      {!isOpen && (
        <button
          onClick={handleOpen}
          onMouseDown={onDragStart(setBtnPos, currentBtnPos, { w: BUTTON_SIZE, h: BUTTON_SIZE })}
          onTouchStart={onDragStart(setBtnPos, currentBtnPos, { w: BUTTON_SIZE, h: BUTTON_SIZE })}
          className="fixed z-[60] flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-purple-600 to-indigo-600 text-white shadow-lg hover:shadow-xl hover:scale-105 transition-all duration-200 cursor-grab active:cursor-grabbing"
          style={{ left: currentBtnPos.x, top: currentBtnPos.y }}
          aria-label="Open AI assistant"
          data-window-no-drag
        >
          <MessageCircle className="h-6 w-6" />
        </button>
      )}

      {/* Chat panel stays mounted while closed so active recordings survive route changes. */}
      <div
        className={`fixed z-[60] flex flex-col rounded-2xl border border-border/50 bg-background shadow-2xl ${isOpen ? '' : 'pointer-events-none invisible'}`}
        style={{ left: currentPanelPos.x, top: currentPanelPos.y, width: size.w, height: size.h }}
        aria-hidden={!isOpen}
        data-window-no-drag
      >
          {/* Header — draggable */}
          <div
            className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/30 cursor-grab active:cursor-grabbing select-none rounded-t-2xl"
            onMouseDown={onDragStart(setPanelPos, currentPanelPos, size)}
            onTouchStart={onDragStart(setPanelPos, currentPanelPos, size)}
          >
            <div className="flex items-center gap-2">
              <GripVertical className="h-4 w-4 text-muted-foreground" />
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-purple-600 to-indigo-600">
                <MessageCircle className="h-3 w-3 text-white" />
              </div>
              <span className="text-sm font-semibold">ScholarCal Assistant</span>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="rounded-full p-1.5 hover:bg-muted transition-colors"
              aria-label="Close assistant"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* AIChat fills remaining space */}
          <div className="flex-1 min-h-0 overflow-hidden rounded-b-2xl">
            <AIChat onEventConfirmed={handleEventConfirmed} />
          </div>

          {/* Resize handles — edges */}
          <div className="absolute top-4 -right-1 bottom-4 w-2 cursor-e-resize" onMouseDown={onResizeStart('r')} onTouchStart={onResizeStart('r')} />
          <div className="absolute -bottom-1 left-4 right-4 h-2 cursor-s-resize" onMouseDown={onResizeStart('b')} onTouchStart={onResizeStart('b')} />
          <div className="absolute top-4 -left-1 bottom-4 w-2 cursor-w-resize" onMouseDown={onResizeStart('l')} onTouchStart={onResizeStart('l')} />
          <div className="absolute -top-1 left-4 right-4 h-2 cursor-n-resize" onMouseDown={onResizeStart('t')} onTouchStart={onResizeStart('t')} />
          {/* Resize handles — corners */}
          <div className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-se-resize" onMouseDown={onResizeStart('br')} onTouchStart={onResizeStart('br')} />
          <div className="absolute -bottom-1.5 -left-1.5 h-4 w-4 cursor-sw-resize" onMouseDown={onResizeStart('bl')} onTouchStart={onResizeStart('bl')} />
          <div className="absolute -top-1.5 -right-1.5 h-4 w-4 cursor-ne-resize" onMouseDown={onResizeStart('tr')} onTouchStart={onResizeStart('tr')} />
          <div className="absolute -top-1.5 -left-1.5 h-4 w-4 cursor-nw-resize" onMouseDown={onResizeStart('tl')} onTouchStart={onResizeStart('tl')} />
      </div>
    </>
  )
}
