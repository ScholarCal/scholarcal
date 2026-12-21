import { useEffect, useCallback } from 'react'

export interface KeyboardShortcutActions {
  onNewEvent?: () => void
  onToday?: () => void
  onViewMonth?: () => void
  onViewWeek?: () => void
  onViewDay?: () => void
  onPrevious?: () => void
  onNext?: () => void
  onEscape?: () => void
  onFocusChat?: () => void
  onShowHelp?: () => void
  onToggleChat?: () => void
  onToggleSidebar?: () => void
  /** The day's-events panel on the right of the calendar. */
  onToggleEventsPanel?: () => void
  onOpenSharedCalendars?: () => void
  onToggleCalendarDensity?: () => void
  onGoTo?: (path: string) => void
}

const INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'MATH-FIELD'])

function runShortcut(
  e: KeyboardEvent,
  action: (() => void) | undefined,
  options: { preventDefault?: boolean } = {},
) {
  // Multiple app layers register shortcut maps. A layer that does not own a
  // command must leave the event untouched so the page-level owner can handle
  // it (for example, ClientLayout does not own the calendar density command).
  if (!action) return
  if (options.preventDefault !== false) e.preventDefault()
  action()
}

export function dispatchKeyboardShortcut(
  e: KeyboardEvent,
  actions: KeyboardShortcutActions,
) {
  // Don't trigger shortcuts when typing in form fields
  const target = e.target as HTMLElement
  if (INPUT_TAGS.has(target.tagName)) return
  if (target.isContentEditable) return
  if (typeof target.closest === 'function' && target.closest('math-field')) return

  // Don't handle key combos (Ctrl/Cmd/Alt)
  if (e.ctrlKey || e.metaKey || e.altKey) return

  // `key` is layout-dependent and can be `Unidentified` in embedded WebViews.
  // `code` keeps the physical D shortcut reliable on macOS and in the desktop
  // shell while preserving the normal character-key behavior elsewhere.
  const key = e.code === 'KeyD' ? 'd' : e.key

  switch (key) {
    case 'n':
    case 'N':
      runShortcut(e, actions.onNewEvent)
      break
    case 't':
    case 'T':
      runShortcut(e, actions.onToday)
      break
    case '1':
      runShortcut(e, actions.onViewMonth)
      break
    case '2':
      runShortcut(e, actions.onViewWeek)
      break
    case '3':
      runShortcut(e, actions.onViewDay)
      break
    case 'ArrowLeft':
      runShortcut(e, actions.onPrevious)
      break
    case 'ArrowRight':
      runShortcut(e, actions.onNext)
      break
    case 'Escape':
      runShortcut(e, actions.onEscape, { preventDefault: false })
      break
    case '/':
      runShortcut(e, actions.onFocusChat)
      break
    case '?':
      runShortcut(e, actions.onShowHelp)
      break
    case 'c':
    case 'C':
      runShortcut(e, actions.onToggleChat)
      break
    // Bracket pair for the two panels: `[` is the left sidebar, `]` the
    // assistant on the right, so the keys sit the way the panels do. `C` stays
    // as the original assistant shortcut rather than being retired.
    case '[':
      runShortcut(e, actions.onToggleSidebar)
      break
    case ']':
      runShortcut(e, actions.onToggleChat)
      break
    case 'e':
    case 'E':
      runShortcut(e, actions.onToggleEventsPanel)
      break
    case 's':
    case 'S':
      runShortcut(e, actions.onOpenSharedCalendars)
      break
    case 'd':
    case 'D':
      // Key repeat can otherwise toggle twice and appear to do nothing.
      if (!e.repeat) runShortcut(e, actions.onToggleCalendarDensity)
      break
    case '4':
      if (actions.onGoTo) runShortcut(e, () => actions.onGoTo?.('/dashboard'))
      break
    case '5':
      if (actions.onGoTo) runShortcut(e, () => actions.onGoTo?.('/contacts'))
      break
    case '6':
      if (actions.onGoTo) runShortcut(e, () => actions.onGoTo?.('/settings'))
      break
    case '7':
      if (actions.onGoTo) runShortcut(e, () => actions.onGoTo?.('/videos'))
      break
    case '8':
      if (actions.onGoTo) runShortcut(e, () => actions.onGoTo?.('/meetings'))
      break
  }
}

export function useKeyboardShortcuts(actions: KeyboardShortcutActions) {
  const handler = useCallback(
    (e: KeyboardEvent) => dispatchKeyboardShortcut(e, actions),
    [actions],
  )

  useEffect(() => {
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [handler])
}
