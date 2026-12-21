import { describe, expect, it, vi } from 'vitest'
import {
  NOTE_TABLE_COMMANDS,
  resolveNoteTableCommands,
  type NoteTableCommandId,
  type NoteTableSurface,
} from './noteTableCommands'

function fakeSurface(options: {
  inside: boolean
  disabled?: NoteTableCommandId[]
}): NoteTableSurface & { ran: NoteTableCommandId[] } {
  const ran: NoteTableCommandId[] = []
  return {
    ran,
    isInsideTable: () => options.inside,
    canRun: (command) => !(options.disabled ?? []).includes(command),
    run: (command) => { ran.push(command) },
  }
}

describe('resolveNoteTableCommands', () => {
  it('TC-NOTE-T1: offers nothing while the cursor is outside a table', () => {
    expect(resolveNoteTableCommands(fakeSurface({ inside: false }))).toEqual([])
  })

  it('TC-NOTE-T2: inside a table, every editing control is offered', () => {
    const commands = resolveNoteTableCommands(fakeSurface({ inside: true }))
    expect(commands.map((command) => command.id)).toEqual([
      'addRowAfter',
      'deleteRow',
      'addColumnAfter',
      'deleteColumn',
      'toggleHeaderRow',
      'deleteTable',
    ])
    // The bug report: rows, columns, and removing the table were all unreachable.
    expect(commands.every((command) => command.enabled)).toBe(true)
  })

  it('TC-NOTE-T3: a command the editor refuses is shown disabled, not hidden', () => {
    const commands = resolveNoteTableCommands(fakeSurface({ inside: true, disabled: ['deleteRow'] }))
    const deleteRow = commands.find((command) => command.id === 'deleteRow')
    expect(deleteRow?.enabled).toBe(false)
    expect(commands).toHaveLength(NOTE_TABLE_COMMANDS.length)
  })

  it('TC-NOTE-T4: running a control delegates to the editor exactly once', () => {
    const surface = fakeSurface({ inside: true })
    const commands = resolveNoteTableCommands(surface)
    commands.find((command) => command.id === 'addColumnAfter')?.run()
    commands.find((command) => command.id === 'deleteTable')?.run()
    expect(surface.ran).toEqual(['addColumnAfter', 'deleteTable'])
  })

  it('TC-NOTE-T5: a disabled control does nothing when clicked anyway', () => {
    const surface = fakeSurface({ inside: true, disabled: ['deleteColumn'] })
    resolveNoteTableCommands(surface).find((command) => command.id === 'deleteColumn')?.run()
    expect(surface.ran).toEqual([])
  })

  it('TC-NOTE-T6: destructive controls are marked so the UI can warn', () => {
    const destructive = NOTE_TABLE_COMMANDS.filter((command) => command.destructive).map((c) => c.id)
    expect(destructive).toEqual(['deleteRow', 'deleteColumn', 'deleteTable'])
  })

  it('TC-NOTE-T7: availability is re-read at click time, not frozen at render', () => {
    const canRun = vi.fn().mockReturnValue(true)
    const run = vi.fn()
    const commands = resolveNoteTableCommands({ isInsideTable: () => true, canRun, run })
    canRun.mockReturnValue(false)
    commands[0].run()
    expect(run).not.toHaveBeenCalled()
  })
})
