/**
 * The table controls a note's toolbar offers while the cursor sits in a table.
 *
 * Inserting a table already worked; nothing could edit one afterwards — no way
 * to add a row, remove a column, or delete the table again. TipTap ships all of
 * those commands, so what was missing was the surface.
 *
 * The commands are declared as data and resolved against a narrow port rather
 * than reaching into the editor directly, so which controls appear, and when
 * they are disabled, is decided by logic that runs without a DOM.
 */

import type { Editor } from '@tiptap/react'

export type NoteTableCommandId =
  | 'addRowAfter'
  | 'deleteRow'
  | 'addColumnAfter'
  | 'deleteColumn'
  | 'toggleHeaderRow'
  | 'deleteTable'

/** The slice of a rich-text editor the table controls depend on. */
export interface NoteTableSurface {
  /** Whether the selection currently sits inside a table. */
  isInsideTable(): boolean
  /** Whether the command would change anything right now. */
  canRun(command: NoteTableCommandId): boolean
  run(command: NoteTableCommandId): void
}

export type NoteTableCommand = {
  id: NoteTableCommandId
  /** Tooltip and accessible name. */
  label: string
  /** Removes content, so the button is styled as a warning. */
  destructive: boolean
}

export const NOTE_TABLE_COMMANDS: readonly NoteTableCommand[] = [
  { id: 'addRowAfter', label: 'Add row below', destructive: false },
  { id: 'deleteRow', label: 'Delete row', destructive: true },
  { id: 'addColumnAfter', label: 'Add column right', destructive: false },
  { id: 'deleteColumn', label: 'Delete column', destructive: true },
  { id: 'toggleHeaderRow', label: 'Toggle header row', destructive: false },
  { id: 'deleteTable', label: 'Delete table', destructive: true },
]

export type ResolvedNoteTableCommand = NoteTableCommand & {
  enabled: boolean
  run: () => void
}

/**
 * The controls to render. Empty outside a table, so the toolbar does not grow
 * for people who never insert one.
 */
export function resolveNoteTableCommands(surface: NoteTableSurface): ResolvedNoteTableCommand[] {
  if (!surface.isInsideTable()) return []
  return NOTE_TABLE_COMMANDS.map((command) => ({
    ...command,
    enabled: surface.canRun(command.id),
    run: () => {
      // A disabled control should never act, even if something clicks it anyway.
      if (!surface.canRun(command.id)) return
      surface.run(command.id)
    },
  }))
}

/** Adapts a TipTap editor to the port above. */
export class TiptapTableSurface implements NoteTableSurface {
  constructor(private readonly editor: Editor) {}

  isInsideTable(): boolean {
    return this.editor.isActive('table')
  }

  canRun(command: NoteTableCommandId): boolean {
    const chain = this.editor.can().chain().focus() as unknown as Record<string, (() => { run: () => boolean }) | undefined>
    const step = chain[command]
    return typeof step === 'function' ? Boolean(step().run()) : false
  }

  run(command: NoteTableCommandId): void {
    const chain = this.editor.chain().focus() as unknown as Record<string, (() => { run: () => boolean }) | undefined>
    chain[command]?.().run()
  }
}
