'use client'

import { useState, useEffect, useRef, useCallback } from 'react'

const STORAGE_KEY = 'scholarcal.chat.panelWidth'
const DEFAULT_WIDTH = 320
const MIN_WIDTH = 200
const MAX_WIDTH = 560

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

export function useChatPanelWidth() {
  const [width, setWidthRaw] = useState(DEFAULT_WIDTH)
  const [hydrated, setHydrated] = useState(false)
  const dragging = useRef(false)
  const startX = useRef(0)
  const startWidth = useRef(DEFAULT_WIDTH)

  // Rehydrate from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored) {
        const n = parseInt(stored, 10)
        if (!isNaN(n)) setWidthRaw(clamp(n, MIN_WIDTH, MAX_WIDTH))
      }
    } catch { /* ignore */ }
    setHydrated(true)
  }, [])

  const setWidth = useCallback((w: number) => {
    const clamped = clamp(w, MIN_WIDTH, MAX_WIDTH)
    setWidthRaw(clamped)
    try { localStorage.setItem(STORAGE_KEY, String(clamped)) } catch { /* ignore */ }
  }, [])

  // Drag handlers — attached to window so mouse can leave the handle
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    dragging.current = true
    startX.current = e.clientX
    startWidth.current = width

    const onMouseMove = (ev: MouseEvent) => {
      if (!dragging.current) return
      // Dragging left = wider; dragging right = narrower
      const delta = startX.current - ev.clientX
      setWidth(startWidth.current + delta)
    }

    const onMouseUp = () => {
      dragging.current = false
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }, [width, setWidth])

  return { width, setWidth, onMouseDown, hydrated, MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH }
}
