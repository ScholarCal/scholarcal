'use client'

import { useEffect, useState } from 'react'
import { shortcutFor, formatKeys, type ShortcutId } from '@/lib/shortcuts/registry'

/**
 * The corner readout: hover anything, see what key runs it.
 *
 * Modelled on the hint bar in FL Studio, where pointing at a control tells you
 * what it is without clicking it. Shortcuts are otherwise undiscoverable — they
 * exist only in a help dialog nobody opens, so people re-learn the UI by hunting
 * for buttons every time.
 *
 * Implemented as one document-level listener rather than a wrapper around every
 * button: controls opt in with a `data-shortcut` attribute (see `shortcutProps`
 * in the registry), which keeps the hint out of their render paths entirely and
 * means a control added later needs one prop, not a new component.
 */
export function ShortcutHintBar() {
  const [hinted, setHinted] = useState<ShortcutId | null>(null)

  useEffect(() => {
    const onPointerOver = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const owner = target.closest('[data-shortcut]')
      const id = owner?.getAttribute('data-shortcut') as ShortcutId | null | undefined
      // Only adopt ids the registry knows, so a stale attribute shows nothing
      // rather than an empty pill.
      setHinted(id && shortcutFor(id) ? id : null)
    }

    // Keyboard users get the same hint when focus lands on a control.
    const onFocusIn = onPointerOver
    const clear = () => setHinted(null)

    document.addEventListener('pointerover', onPointerOver)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('pointerleave', clear)
    window.addEventListener('blur', clear)
    return () => {
      document.removeEventListener('pointerover', onPointerOver)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('pointerleave', clear)
      window.removeEventListener('blur', clear)
    }
  }, [])

  const shortcut = hinted ? shortcutFor(hinted) : null

  return (
    <div
      // Present but empty when nothing is hovered, so it never shifts layout.
      // aria-live rather than a tooltip role: this is ambient commentary on what
      // the pointer is over, not a label for the focused control — that is what
      // the control's own title/aria-label is for.
      aria-live="polite"
      className="pointer-events-none fixed right-3 top-3 z-[70] hidden lg:block"
    >
      {shortcut && (
        <div className="flex items-center gap-2 rounded-md border bg-background/95 px-2.5 py-1.5 text-xs shadow-sm backdrop-blur">
          <span className="text-muted-foreground">{shortcut.label}</span>
          <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold">
            {formatKeys(shortcut.id)}
          </kbd>
        </div>
      )}
    </div>
  )
}
