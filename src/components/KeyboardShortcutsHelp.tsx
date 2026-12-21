'use client'

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { formatKeys, shortcutsByGroup } from '@/lib/shortcuts/registry'

interface KeyboardShortcutsHelpProps {
  isOpen: boolean
  onClose: () => void
}

/**
 * Reads from the shortcut registry rather than its own list.
 *
 * The hand-written copy this replaced had already fallen behind what the
 * dispatcher actually handled, which is the failure mode a help dialog can least
 * afford — it is the one place a user goes to be told the truth.
 */
export function KeyboardShortcutsHelp({ isOpen, onClose }: KeyboardShortcutsHelpProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Hover any button to see its shortcut in the top-right corner.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto py-2">
          {shortcutsByGroup().map(({ group, shortcuts }) => (
            <div key={group} className="space-y-1.5">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {group}
              </h4>
              {shortcuts.map((shortcut) => (
                <div key={shortcut.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">{shortcut.label}</span>
                  <kbd className="inline-flex min-w-[28px] items-center justify-center rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">
                    {formatKeys(shortcut.id)}
                  </kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
