import { describe, expect, it, vi } from 'vitest'

import {
  dispatchKeyboardShortcut,
  type KeyboardShortcutActions,
} from './useKeyboardShortcuts'

type DispatchOptions = {
  tagName?: string
  isContentEditable?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  code?: string
  repeat?: boolean
}

function dispatchKey(
  key: string,
  actions: KeyboardShortcutActions,
  options: DispatchOptions = {},
) {
  const preventDefault = vi.fn()
  const event = {
    key,
    target: {
      tagName: options.tagName ?? 'DIV',
      isContentEditable: options.isContentEditable ?? false,
    },
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    altKey: options.altKey ?? false,
    code: options.code ?? '',
    repeat: options.repeat ?? false,
    preventDefault,
  } as unknown as KeyboardEvent

  dispatchKeyboardShortcut(event, actions)
  return preventDefault
}

describe('keyboard shortcut dispatch logic', () => {
  it('N triggers onNewEvent', () => {
    const actions = { onNewEvent: vi.fn() }
    dispatchKey('n', actions)
    expect(actions.onNewEvent).toHaveBeenCalledOnce()
  })

  it('T triggers onToday', () => {
    const actions = { onToday: vi.fn() }
    dispatchKey('t', actions)
    expect(actions.onToday).toHaveBeenCalledOnce()
  })

  it('E toggles the events sidebar, and leaves the key alone where nothing owns it', () => {
    const actions = { onToggleEventsPanel: vi.fn() }
    dispatchKey('e', actions)
    dispatchKey('E', actions)
    expect(actions.onToggleEventsPanel).toHaveBeenCalledTimes(2)
    expect(dispatchKey('e', {})).not.toHaveBeenCalled()
  })

  it('C toggles the chat panel', () => {
    const actions = { onToggleChat: vi.fn() }
    dispatchKey('c', actions)
    dispatchKey('C', actions)
    expect(actions.onToggleChat).toHaveBeenCalledTimes(2)
  })

  it('D toggles the comfortable / dense month layout', () => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    const lowerPreventDefault = dispatchKey('d', actions)
    const upperPreventDefault = dispatchKey('D', actions)

    expect(actions.onToggleCalendarDensity).toHaveBeenCalledTimes(2)
    expect(lowerPreventDefault).toHaveBeenCalledOnce()
    expect(upperPreventDefault).toHaveBeenCalledOnce()
  })

  it('uses the physical KeyD code when macOS does not identify the key', () => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    const preventDefault = dispatchKey('Unidentified', actions, { code: 'KeyD' })

    expect(actions.onToggleCalendarDensity).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('does not toggle repeatedly while D is held', () => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    const preventDefault = dispatchKey('d', actions, { code: 'KeyD', repeat: true })

    expect(actions.onToggleCalendarDensity).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('does not consume D in a layout that does not own the density action', () => {
    const preventDefault = dispatchKey('d', {})
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('1/2/3 trigger view changes', () => {
    const actions = { onViewMonth: vi.fn(), onViewWeek: vi.fn(), onViewDay: vi.fn() }
    dispatchKey('1', actions)
    dispatchKey('2', actions)
    dispatchKey('3', actions)
    expect(actions.onViewMonth).toHaveBeenCalledOnce()
    expect(actions.onViewWeek).toHaveBeenCalledOnce()
    expect(actions.onViewDay).toHaveBeenCalledOnce()
  })

  it('4/5/6/7/8 trigger navigation', () => {
    const actions = { onGoTo: vi.fn() }
    for (const key of ['4', '5', '6', '7', '8']) dispatchKey(key, actions)

    expect(actions.onGoTo.mock.calls).toEqual([
      ['/dashboard'],
      ['/contacts'],
      ['/settings'],
      ['/videos'],
      ['/meetings'],
    ])
  })

  it('arrow keys trigger navigation', () => {
    const actions = { onPrevious: vi.fn(), onNext: vi.fn() }
    dispatchKey('ArrowLeft', actions)
    dispatchKey('ArrowRight', actions)
    expect(actions.onPrevious).toHaveBeenCalledOnce()
    expect(actions.onNext).toHaveBeenCalledOnce()
  })

  it.each(['INPUT', 'TEXTAREA', 'SELECT'])('suppresses shortcuts in %s elements', (tagName) => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    dispatchKey('d', actions, { tagName })
    expect(actions.onToggleCalendarDensity).not.toHaveBeenCalled()
  })

  it('suppresses shortcuts inside custom math field editors', () => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    dispatchKey('d', actions, { tagName: 'MATH-FIELD' })
    expect(actions.onToggleCalendarDensity).not.toHaveBeenCalled()
  })

  it('suppresses shortcuts in content-editable elements', () => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    dispatchKey('d', actions, { isContentEditable: true })
    expect(actions.onToggleCalendarDensity).not.toHaveBeenCalled()
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Meta', { metaKey: true }],
    ['Alt', { altKey: true }],
  ] as const)('suppresses %s-modified shortcuts', (_label, options) => {
    const actions = { onToggleCalendarDensity: vi.fn() }
    dispatchKey('d', actions, options)
    expect(actions.onToggleCalendarDensity).not.toHaveBeenCalled()
  })

  it('/ triggers onFocusChat', () => {
    const actions = { onFocusChat: vi.fn() }
    dispatchKey('/', actions)
    expect(actions.onFocusChat).toHaveBeenCalledOnce()
  })

  it('? triggers onShowHelp', () => {
    const actions = { onShowHelp: vi.fn() }
    dispatchKey('?', actions)
    expect(actions.onShowHelp).toHaveBeenCalledOnce()
  })

  it('Escape triggers onEscape without preventing the default', () => {
    const actions = { onEscape: vi.fn() }
    const preventDefault = dispatchKey('Escape', actions)
    expect(actions.onEscape).toHaveBeenCalledOnce()
    expect(preventDefault).not.toHaveBeenCalled()
  })
})
