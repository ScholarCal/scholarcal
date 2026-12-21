const ASSISTANT_DOCK_BASE_CLASSES =
  'w-full max-w-2xl px-4 flex flex-col items-center gap-3'

const ASSISTANT_RESTORE_BUTTON_CLASSES =
  'flex rounded-full shadow-lg bg-background hover:bg-accent border border-border text-foreground px-4 py-2 text-xs font-semibold items-center gap-1.5'

export function getAssistantDockClasses(): string {
  return ASSISTANT_DOCK_BASE_CLASSES
}

export function getAssistantRestoreButtonClasses(): string {
  return ASSISTANT_RESTORE_BUTTON_CLASSES
}

export function shouldShowAssistantToolbarRestore(hidden: boolean, isMobileViewport: boolean): boolean {
  return hidden && !isMobileViewport
}

/**
 * The dashboard owns one outer visibility bit for its assistant. Every toggle
 * affordance (mobile AI button, keyboard shortcut, and desktop controls) must
 * use the same transition so both open -> closed and closed -> open work.
 */
export function nextAssistantHiddenState(hidden: boolean): boolean {
  return !hidden
}

export function getAssistantDockPosition(hidden: boolean, isMobileViewport: boolean) {
  return {
    bottom: isMobileViewport
      ? 'max(5rem, calc(env(safe-area-inset-bottom, 0px) + 4rem))'
      : 'max(1.5rem, env(safe-area-inset-bottom, 0px))',
    zIndex: hidden ? 80 : 40,
  }
}
